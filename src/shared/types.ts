import type { ChatMark, MarkColor } from './chatmarks'
import type { UiApi } from './uiTypes'
import type { UpdateApi } from './updateTypes'
import type { CloudApi } from './cloudTypes' // Cloud-Eingang
import type { Handoff, HandoverApi } from './handover'
import type { ImplementApi, ImplementState, ProjectImplement, ShipState } from './implementTypes'
// ZUSCHAUEN: Abschnitt „Gesehen“ an Video-Karten und IPC (watch.ts)
import type { CardWatch, WatchApi } from './watch'
import type { CanvasApi } from './canvasTypes'
// ── REMOTE: Cloud-Coding (remoteTypes.ts) ──
import type { RemoteApi, RemoteTaskState } from './remoteTypes'
import type { SkillImportApi } from './skillImportTypes'
import type { ProjektWissenApi } from './projektwissenTypes' // PROJEKTWISSEN
import type { StudioApi } from './studio' // STUDIO
import type { MetaApi } from './meta' // META
import type { RobloxAnsichtApi } from './robloxAnsicht' // ROBLOX-ANSICHT
import type { UploadPostApi } from './uploadPost' // POSTING-DIENST
import type { RedaktionApi } from './redaktion' // REDAKTIONSPLAN
import type { LeitplankenApi } from './leitplanken' // LEITPLANKEN
import type { OutgoingFile, SavedFile } from './attachments'

export type TeamId = 'coding' | 'design' | 'marketing' | 'content' | 'assistenz' | 'baxos' | '3d' | 'roblox'
/**
 * PARALLEL: Spur eines Teams. Ein Team kann mehrere Aufgaben gleichzeitig bearbeiten, jede in einer eigenen
 * Spur mit eigenem Agent-Prozess: die erste heißt wie das Team („design“), weitere „design~2“, „design~3“ …
 */
export type Lane = TeamId | `${TeamId}~${number}`
export const laneTeam = (l: string): TeamId => l.split('~')[0] as TeamId
export const laneOf = (t: { team: TeamId; lane?: string }): Lane => (t.lane as Lane | undefined) ?? t.team

export interface TeamDef {
  id: TeamId
  name: string
  colorVar: string
  focus: string
}

export const TEAMS: TeamDef[] = [
  { id: 'coding', name: 'Coding', colorVar: '--team-coding', focus: 'Softwareentwicklung, Code-Review, Architektur' },
  { id: 'design', name: 'Design', colorVar: '--team-design', focus: 'UI-Design, Design-Tokens, Layouts' },
  { id: 'marketing', name: 'Marketing', colorVar: '--team-marketing', focus: 'Kampagnen, Anzeigen, Positionierung' },
  { id: 'content', name: 'Content', colorVar: '--team-content', focus: 'Artikel, Social-Media-Texte, Redaktionsplan' },
  { id: 'assistenz', name: 'Assistenz', colorVar: '--team-assistenz', focus: 'Termine, Planung, Organisation, Recherche' },
  { id: 'baxos', name: 'BaxOS', colorVar: '--team-baxos', focus: 'BaxOS selbst weiterentwickeln: Quelltext, Tests, Oberfläche' },
  // 3D: baut Szenen, Modelle und Kamerafahrten in Blender (blenderJobs.ts), meist im Auftrag anderer Teams.
  { id: '3d', name: '3D', colorVar: '--team-3d', focus: '3D-Szenen, Modelle, Kamerafahrten und Clips in Blender' },
  // Roblox: Code-Team für das Spiel in Baxter17/Clean-a-Haunted-Hotel (robloxTeam.ts), mit Roblox Studio als Verbindung.
  { id: 'roblox', name: 'Roblox', colorVar: '--team-roblox', focus: 'Roblox-Spiel: Luau-Skripte, Studio, Tests' }
]

export interface ChatMessage {
  id: string
  role: 'user' | 'assistant' | 'error' | 'note'
  /** Anzeigename des Absenders, z. B. „Fable“ oder „Haiku“. */
  who?: string
  text: string
  at: string
  /** 3D: Bilder einer Vorschau oder Probe aus Blender, als Asset-Pfad (probe/blender/<datei>) mit Beschriftung. */
  images?: { asset: string; label: string }[]
  /** 3D: Szene, zu der die Bilder gehören („In Blender öffnen“, „Im Board unter 3D“). */
  scene?: string
  /** ZWISCHENFRAGE: Nachricht an den Master während einer laufenden Aufgabe, kein neuer Auftrag an das Team. */
  frage?: boolean
  /** VORGABEN: Änderung, die der Master an die laufende Aufgabe gegeben hat. */
  aenderung?: boolean
  /** ERST ANTWORTEN: Nachricht des Teams während der Arbeit (was es vorhat, was es herausfindet), nicht das Ergebnis. */
  zwischen?: boolean
  /** EINE ZEILE: gesammelte Schritte der Arbeit statt einzelner Protokollzeilen (schritte.ts). text ist dann leer. */
  arbeit?: Arbeit
}

/** EINE ZEILE: ein Schritt in normaler Sprache. Bei lesen und aendern ist was der Dateiname, sonst ein ganzer Satz. */
export interface Schritt {
  at: string
  art: 'lesen' | 'aendern' | 'pruefen' | 'sonst' | 'sagt' | 'frei'
  was: string
  /** Kennung des Werkzeugaufrufs, damit ein Fehlschlag den richtigen Schritt trifft. */
  id?: string
  /** Das Werkzeug meldete einen Fehler oder Thomas hat abgelehnt. */
  fehler?: true
}

/** EINE ZEILE: ein Stück Arbeit ohne Unterbrechung. */
export interface Arbeit {
  von: string
  bis?: string
  fertig?: boolean
  schritte: Schritt[]
  /** Zahl der Schritte, auch wenn die ältesten herausgefallen sind. Freigaben zählen nicht. */
  anzahl: number
  /** Was gerade passiert („Liest Hud.luau“), nur solange die Arbeit läuft. */
  jetzt?: string
}

/** 3D: Szene aus Blender im Board (Reiter 3D). karte = aktuelle .glb-Karte der Szene. */
export interface BlenderScene {
  id: string
  titel: string
  fassung: number
  geaendert: string
  team: TeamId
  karte?: string
  /** Fassung, die die 3D-Ansicht der Karte zeigt (kann hinter fassung liegen). */
  karteFassung?: number
  chatId?: string
}

export type Role = 'orchestrator' | 'executor' | 'analyzer' | 'critic' | 'consolidator' | 'categorizer'

// REMOTE: 'cloud' = die Ausführung läuft als Job auf dem Server, kein lokaler Lauf (nicht in RUNNING).
// ANHALTEN: 'angehalten' = von Thomas angehalten, belegt keine Spur, geht mit „Fortsetzen“ weiter (nicht in RUNNING).
export type TaskStatus = 'planung' | 'ausfuehrung' | 'pruefung' | 'nachbessern' | 'freigegeben' | 'wartet' | 'eskaliert' | 'verworfen' | 'fehler' | 'cloud' | 'angehalten'

export interface Plan {
  rueckfrage?: string
  /** ERST ANTWORTEN: was das Team Thomas sofort schreibt: was es verstanden hat und was es vorhat. */
  antwort?: string
  /** frage = direkte Antwort ohne Kriterien, Prüfung und Kritik. */
  art?: 'frage' | 'aufgabe'
  komplexitaet: 'S' | 'M' | 'L'
  modell: 'standard' | 'stark'
  kriterien: string[]
  auftrag: string
  /** Blickwinkel der Kritiker bei großen Aufgaben, höchstens drei. Fehlt es, gilt die Staffelung in critic.ts. */
  kritiker?: { blickwinkel: string }[]
  /** Teile, die besser bei einem anderen Chat oder Team liegen: werden dort als Todo abgelegt. */
  uebergaben?: Handoff[]
  /** UMSETZUNG: fester Plan einer Umsetzung; der Ausführer bekommt die Regeln aus implementPrompt.ts. */
  umsetzung?: boolean
  /** Baut neue Oberfläche oder ändert sie sichtbar: erst Entwurf auf dem Canvas, Freigabe, dann Code. */
  oberflaeche?: boolean
}

/** Ein Punkt des Kritikers. „hoch“ löst eine Nachbesserung aus. */
export interface CritiquePoint {
  schwere: 'hoch' | 'mittel' | 'niedrig'
  befund: string
  vorschlag: string
}

/** Urteil eines Kritikers mit seinem Blickwinkel. */
export interface Critique {
  blickwinkel: string
  urteil: string
  punkte: CritiquePoint[]
}

/** Schritt, in dem eine Aufgabe gescheitert ist. */
export type TaskStep = 'planung' | 'ausfuehrung' | 'pruefung' | 'kritik' | 'freigabe'

export interface Verdict {
  pass: boolean
  verletzt: string[]
  hinweise: string
}

export interface Task {
  id: string
  team: TeamId
  /** PARALLEL: Spur, in der die Aufgabe läuft (fehlt = erste Spur des Teams). */
  lane?: string
  text: string
  /** VORGABEN: Wortlaut von Thomas ohne die Zusätze von BaxOS (Karten-Regel, Anhänge, Skills, Bausteine, Canvas). Fehlt = text. */
  original?: string
  /** VORGABEN: Änderungen von Thomas während der Arbeit (über den Master). Gelten für Plan, Ausführung, Prüfung und Kritik. */
  aenderungen?: { at: string; text: string }[]
  status: TaskStatus
  plan?: Plan
  model?: string
  /** Anzahl der Ausführungen (1 = erster Versuch). */
  attempts: number
  result?: string
  verdict?: Verdict
  lastFingerprint?: string
  tokens: number
  budget: number
  createdAt: string
  workflowId?: string
  /** Bei Aufgaben in einem verbundenen Projekt: Projekt und Arbeits-Branch. */
  /** LIEFERN: chat = Branch je Chat (folgende Aufgaben des Chats arbeiten auf demselben Branch weiter), start = Stand beim Start der Aufgabe. */
  workspace?: { projectId: string; project: string; branch: string; note?: string; path?: string; worktree?: boolean; chat?: boolean; start?: string }
  /** Geschätzte Kosten in US-Dollar laut SDK, inklusive Cache. Daran hängt die Budgetbremse. */
  costUsd?: number
  /** Budget der Aufgabe in US-Dollar (Stufe S, M, L). */
  budgetUsd?: number
  /** Bis zu so vielen Token hat Thomas die Aufgabe freigegeben (Schwelle für sehr token-intensive Aufgaben). */
  tokenFreigabe?: number
  /** Sitzung des Ausführers. Fortgesetzt wird nur innerhalb der Nachbesserungen dieser Aufgabe. */
  sessionId?: string
  /** Urteile der Kritiker aus der letzten Runde. */
  critiques?: Critique[]
  /** Schritt, in dem die Aufgabe gescheitert ist (für die Anzeige im Aufgabenpanel). */
  failedStep?: TaskStep
  /** Ergebnistext, der schon im Verlauf steht (nach einer Eskalation), damit er nicht doppelt erscheint. */
  shown?: string
  /** Von Thomas übernommen, ohne dass die Prüfung bestanden war (etwa nach erreichter Kostengrenze). */
  unchecked?: boolean
  /** Im Lauf wurden Webinhalte gelesen. Gelerntes daraus wird nur ein Vorschlag. */
  webContent?: boolean
  /** Gesetzt, solange die Aufgabe auf eine Antwort von Thomas wartet: „pausiert, wartet auf dich“. */
  paused?: { reason: string; since: string }
  /** true = durch einen Neustart von BaxOS beendet. */
  interrupted?: boolean
  /** ANHALTEN: Stand zum Fortsetzen, nach „Anhalten“ oder nach einem Neustart mitten im Lauf (anhalten.ts). */
  halt?: TaskHalt
  // ── AUFTRAG: Aufträge an andere Teams mit Rückweg (auftraege.ts) ──
  /** Aufträge dieser Aufgabe an andere Teams (auftrag_an_team). */
  auftraege?: TeamAuftrag[]
  /** Gesetzt, solange die Aufgabe auf Ergebnisse ihrer Aufträge wartet. Belegt dabei keine Spur. */
  auftragWarten?: { seit: string }
  /** Diese Aufgabe ist ein Auftrag einer anderen Aufgabe (gibt höchstens einen 3D-Clip beim 3D-Team weiter, auftraege.ts). */
  auftragVon?: { taskId: string; nr: string; team: TeamId; chatId?: string }
  /** Diese Aufgabe ist eine Übergabe (Todo todoId ihres Chats) aus dem Chat chatId. Ergebnis und Fehlschlag gehen dorthin (handover.ts). */
  uebergabe?: { todoId: string; team?: TeamId; chatId?: string }
  /** VERBESSERN: Startpunkt der Arbeitskopie (Branch des Videos, das verbessert wird). */
  basis?: string
  /** Wer das Ergebnis freigegeben hat: nur die Prüfung oder Thomas selbst (Klick im Master oder Push). */
  approval?: 'pruefung' | 'nutzer'
  /** Push- und Pull-Request-Stand bei Projekt-Aufgaben. */
  shipped?: { pushed: boolean; prUrl?: string; removed?: boolean; merged?: boolean }
  /** LIEFERN: Stand des Auslieferns nach „Freigeben“ (holen, zusammenführen, Push, Pull Request, CI, Zusammenführen). */
  liefern?: ShipState
  /** Nachrichten an dieses Team, die nach dieser Aufgabe starten (sichtbare Warteschlange). */
  queued?: QueuedMessage[]
  // ── Für die rechte Leiste im Chat. Alle optional: ältere gespeicherte Aufgaben haben sie nicht. ──
  /** Chat, zu dem die Aufgabe gehört. Ältere Aufgaben ohne Angabe gehören zum ersten Chat des Teams. */
  chatId?: string
  /** Agenten dieser Aufgabe je Rolle (Kritiker je Blickwinkel), laufend aktualisiert. */
  agents?: TaskAgent[]
  /** Wirklich benutzte Skills als „team/slug“: im Auftrag genannt oder vom Agenten gelesen. */
  skillsUsed?: string[]
  /** Wirklich benutzte Verbindungen mit verständlichem Namen (Web, Browser, Kalender, Board …). */
  connections?: string[]
  /** Verbindungen, die die Aufgabe dem Text nach gebraucht hätte und die dem Team fehlen. */
  missing?: string[]
  /** Entstandene Artifacts und Bilder (Karten im Board). */
  outputs?: TaskOutput[]
  /** Bausteine der Marke, die die Aufgabe benutzt hat (baustein_get oder image_generate mit Baustein). */
  blocksUsed?: { id: string; name: string }[]
  /** Andere Chats, die die Aufgabe gelesen oder beschrieben hat (chat_read, chat_note, todo_add). */
  chatsUsed?: string[]
  /** UMSETZUNG: Canvas-Elemente dieser Aufgabe und Ablauf von Projektprüfung, Push und Zusammenführen. */
  implement?: ImplementState
  /** Canvas-Elemente, die die Aufgabe gelesen oder geschrieben hat. */
  canvasUsed?: { id: string; name: string }[]
  // ── REMOTE: Cloud-Coding auf dem eigenen Server (remote.ts) ──
  /** Gesetzt beim Start, wenn im Chat „Cloud“ gewählt war. Danach Stand des Jobs auf dem Server. */
  remote?: RemoteTaskState
}

/** ANHALTEN: Wo eine angehaltene oder unterbrochene Aufgabe stand. Dort geht „Fortsetzen“ weiter. */
export interface TaskHalt {
  step: TaskStep
  at: string
  /** du = „Anhalten“ im Chat, neustart = BaxOS wurde mitten im Lauf beendet, aenderung = Änderung über den Master. */
  by: 'du' | 'neustart' | 'aenderung'
  /** VORGABEN: die Änderung, mit der es gleich weitergeht (bei by 'aenderung'). */
  aenderung?: string
  /** true = angehalten, bevor ein neuer Versuch der Ausführung begann: Fortsetzen startet ihn wie gewohnt. */
  neu?: boolean
}

/** Rolle eines Agenten in Alltagssprache: Plan, Ausführung, Prüfung, Kritik, Gedächtnis (Sitzungsnotiz). */
export type AgentRole = 'plan' | 'ausfuehrung' | 'pruefung' | 'kritik' | 'gedaechtnis'

/** Ein Agent des Teams in einer Aufgabe. */
export interface TaskAgent {
  role: AgentRole
  /** Blickwinkel eines Kritikers. Bei Stufe S prüft die Prüfung mit Blickwinkel zugleich als Kritik. */
  angle?: string
  model: string
  /** geplant = steht nach dem Plan fest, lief aber noch nicht. */
  state: 'geplant' | 'arbeitet' | 'fertig' | 'fehler'
  runs: number
  costUsd: number
  /** TEMPO: Summe der Laufzeiten dieses Agenten in Millisekunden (vom Start des Laufs bis zur Antwort). */
  ms?: number
  /** Start des laufenden Laufs (ISO), für die Live-Dauer in der Leiste. */
  seit?: string
}

/** Etwas, das in der Aufgabe entstanden ist, als Karte im Board. */
/** AUFTRAG: ein Auftrag an ein anderes Team, dessen Ergebnis die Aufgabe abwartet. */
export interface TeamAuftrag {
  /** A1, A2, A3 je Aufgabe. */
  nr: string
  team: TeamId
  /** Chat im anderen Team, in dem der Auftrag läuft. */
  chatId: string
  aufgabe: string
  zusammenhang?: string
  karten?: string[]
  /** Aufgabe im anderen Team, sobald sie gestartet ist. */
  taskId?: string
  state: 'laeuft' | 'fertig' | 'abgelehnt' | 'rueckfrage' | 'zeit'
  /** Ergebnis, Rückfrage oder Grund, gekürzt. */
  ergebnis?: string
  /** Karten, die im Auftrag entstanden sind. */
  ergebnisKarten?: string[]
  seit: string
  ende?: string
  /** true = das Ergebnis ist an den Auftraggeber zurückgegangen. */
  gemeldet?: boolean
  /** Zuletzt im Chat des Auftraggebers gemeldeter Halt des Kindes („fehler“, „eskaliert“), gegen Wiederholungen. */
  hinweis?: string
}

export interface TaskOutput {
  cardId: string
  title: string
  kind: Card['kind']
}

/** Nachricht an ein beschäftigtes Team, startet danach von selbst. */
export interface QueuedMessage {
  id: string
  text: string
  at: string
}

export type AttentionKind = 'rueckfrage' | 'eskalation' | 'budget' | 'freigabe' | 'fehler' | 'ergebnis' | 'neustart' | 'angehalten'

export interface AttentionItem {
  id: string
  team: TeamId
  taskId?: string
  kind: AttentionKind
  title: string
  detail: string
  actions: { id: string; label: string; primary?: boolean }[]
  at: string
  resolved?: string
  /** Wie oft derselbe Eintrag (gleiche Aufgabe, gleicher Text) gemeldet wurde. */
  count?: number
  /** Chat, in den der Eintrag führt. */
  chatId?: string
}

export interface GraphData {
  /** archived: verdichtete Sitzungsnotiz im Archiv (Frontmatter archived: true). */
  nodes: { id: string; title: string; team: string; type: string; degree: number; archived?: boolean }[]
  edges: [string, string][]
}

export const CATEGORIES = ['UI-Design', 'Content', 'Marketing', 'Motion', 'Coding', 'Sonstiges'] as const
export type Category = (typeof CATEGORIES)[number]

export interface Card {
  id: string
  kind: 'image' | 'url' | 'text' | 'artifact' | 'video' | 'model'
  title: string
  note: string
  category: Category
  tags: string[]
  // 'cloud': vom Handy über den Cloud-Eingang (src/main/cloud.ts)
  source: 'drop' | 'paste' | 'url' | 'chat' | 'agent' | 'claude' | 'generiert' | 'cloud'
  team?: TeamId
  url?: string
  text?: string
  /** Dateiname im Asset-Ordner (Bilder). */
  asset?: string
  artifactId?: string
  /** true = Kategorie ist unsicher und sollte von Thomas geprüft werden. */
  review: boolean
  createdAt: string
  archived?: boolean
  /** Herkunft eines Links: x, reddit, pinterest, mobbin oder der Seitenname. */
  origin?: string
  /** Vorschaubild im Asset-Ordner (Video, 3D-Modell, Link). */
  poster?: string
  /** Breite durch Höhe, für das Raster in Originalproportion. */
  ratio?: number
  /** true = liegt im Eingang und wartet aufs Einordnen. */
  inbox?: boolean
  /** Bewegtes Bild (GIF, animiertes WebP): spielt nur beim Überfahren. */
  animated?: boolean
  /** Dateigröße in Bytes (Video, 3D-Modell). */
  size?: number
  /** ZUSCHAUEN: Abschnitt „Gesehen“ einer Video-Karte (Status und Ergebnis der Auswertung). */
  watch?: CardWatch
  /** VERBESSERN: Woher ein Video kommt (Team, Remotion-Projekt, Brief, letzte Bewertung, Fassung davor). */
  herkunft?: VideoHerkunft
  /** MEDIEN: Thomas hat diese Karte eines Agenten „Als Referenz merken“ lassen; sie steht dann im Referenz-Board. */
  referenz?: boolean
}

/** Herkunft einer Video-Karte, damit Thomas sie mit Wünschen zurück an Kritiker und Team geben kann. */
export interface VideoHerkunft {
  team?: TeamId
  /** Ordner des Remotion-Projekts im Arbeitsordner des Teams. */
  projekt?: string
  komposition?: string
  /** Karte des Video-Briefs. */
  brief?: string
  /** Karte mit der vollen Bewertung des Kritikers. */
  bewertung?: string
  /** Video-Karte der Fassung davor. */
  vorgaenger?: string
  /** REFERENZ: Video-Karten, die Thomas dem Auftrag als Referenz mitgab. Sie gelten auch für die nächsten Fassungen. */
  referenzen?: string[]
  /** Arbeits-Branch der Aufgabe, in der das Video entstand (nur mit eigener Arbeitskopie). */
  branch?: string
  /** 3D-Clip: Blender-Szene, aus der er gerendert wurde. */
  szene?: string
}

export const BLOCK_KINDS = ['figur', 'bewegung', 'stil', 'vorlage', 'klang'] as const
export type BlockKind = (typeof BLOCK_KINDS)[number]

/** Wiederverwendbarer Baustein der Marke aus Karten des Boards (Erzähler-Figur, Bewegung, Stil, Vorlage, Klang). */
export interface Block {
  id: string
  name: string
  kind: BlockKind
  /** Ein Satz: wofür. */
  purpose: string
  /** Ein Satz: so verwenden. */
  usage: string
  /** Längere Beschreibung, beim Stil etwa Bildsprache, Farben, Schrift, was vermeiden. */
  details: string
  cards: string[]
  teams: TeamId[] | 'alle'
  /** Wird bei passenden Aufgaben immer mitgegeben. */
  standard: boolean
  /** Vorschlag eines Teams, den Thomas noch bestätigt. */
  draft?: boolean
  createdAt: string
  updatedAt: string
}

export type ArtifactKind = 'html' | 'markdown' | 'text'

export interface Artifact {
  id: string
  title: string
  kind: ArtifactKind
  team?: TeamId
  cardId: string
  /** play: spielbares Paket (bax-canvas://play/<id>) dieser Version, nur bei Imports aus Claude. */
  versions: { n: number; file: string; at: string; play?: string }[]
}

export interface ArtifactView {
  artifact: Artifact
  version: number
  content: string
  /** Spielbares Paket dieser Version: die Karte zeigt es im spielbaren Rahmen. */
  play?: string
}

export interface SkillInfo {
  team: TeamId
  name: string
  slug: string
  description: string
  version: string
  updated: string
  versions: string[]
  derivedFrom?: string
  /** Lässt sich aus dem Team entfernen (alle außer den mitgelieferten). */
  removable?: boolean
  /** Aufgaben und bestandene Prüfungen je Version. */
  outcomes?: Record<string, SkillOutcome>
  /** Die aktuelle Version besteht deutlich seltener als die vorherige (genug Läufe vorausgesetzt). */
  regression?: { previous: string; current: SkillOutcome; before: SkillOutcome }
  /** PROJEKTWISSEN: Standard für das Team, gilt bei jeder Aufgabe ohne /name. */
  standard?: boolean
}

export interface SkillOutcome {
  runs: number
  passed: number
}

export interface Workflow {
  id: string
  name: string
  team: TeamId
  auftrag: string
  kriterien: string[]
  komplexitaet: Plan['komplexitaet']
  modell: Plan['modell']
  runs: number
  createdAt: string
  /** Aufgaben aus diesem Workflow, die geprüft wurden, und wie viele davon bestanden. */
  outcome?: SkillOutcome
  /** Platzhalter im Auftrag ({{eingabe}} zuerst). Wird beim Lesen ermittelt. */
  platzhalter?: string[]
}

/** MERKSÄTZE: „Stichwort → Regel“ eines Teams (src/main/merksaetze.ts). */
export interface MerksatzInfo {
  id: string
  team: string
  stichwort: string
  regel: string
  at: string
  quelle: string
}

export interface Suggestion {
  id: string
  /**
   * skill = Skill eines anderen Teams übernehmen, skill-neu = neuer Skill (aus Lernmaterial oder einer Aufgabe des eigenen Teams),
   * skill-update = Änderung an einem vorhandenen Skill des Teams, notiz = Gedächtnis-Notiz verknüpfen,
   * merksatz = Merksatz aus einer Aufgabe mit Webinhalt (payload.description = Stichwort, body = Regel, slug = ersetzte ID).
   */
  kind: 'skill' | 'skill-neu' | 'skill-update' | 'notiz' | 'merksatz'
  title: string
  fromTeam: TeamId | 'lernen'
  toTeam: TeamId
  why: string
  ref: string
  /** name und slug bei Skill-Vorschlägen des eigenen Teams, base = Version, auf der eine Änderung beruht. */
  payload?: { description: string; body: string; name?: string; slug?: string; base?: string }
  /** Version des Skills, um den es geht. Dieselbe Frage (Skill, Version, Zielteam) kommt nie zweimal. */
  version?: string
  /** Treffende Begriffe, deretwegen die Frage kommt. */
  hits?: string[]
  status: 'offen' | 'angenommen' | 'abgelehnt'
  at: string
}

export interface MotionNode {
  id: string
  type: 'referenz' | 'prompt' | 'generierung' | 'ergebnis' | 'baustein'
  x: number
  y: number
  data: { cardId?: string; blockId?: string; label?: string; text?: string; art?: 'bild' | 'video'; format?: string; dauer?: number }
}

export interface MotionBoard {
  id: string
  name: string
  nodes: MotionNode[]
  edges: { id: string; source: string; target: string }[]
}

export interface ConnectorInfo {
  id: string
  label: string
  enabled: boolean
  teams: TeamId[] | 'alle'
  hint: string
  /** Zugangsdaten, die diese Verbindung braucht. Werte verlassen den Main-Prozess nie. */
  secrets: { name: string; label: string; set: boolean }[]
  ready: boolean
  /** Selbst angelegte Verbindung (eigener MCP-Server), mit ihrer Adresse. */
  custom?: boolean
  url?: string
}

export interface Project {
  id: string
  name: string
  /** owner/name auf GitHub, fehlt bei lokalen Ordnern ohne GitHub-Remote. */
  repo?: string
  path: string
  teams: TeamId[]
  defaultBranch: string
  /**
   * chat = Branch je Chat im Projektordner (Standard, LIEFERN), worktree = eigene Arbeitskopie je Aufgabe,
   * direkt = im Projektordner auf einem Branch je Aufgabe. Fehlt es, gilt chat.
   */
  mode?: 'chat' | 'worktree' | 'direkt'
  /** „Für dieses Projekt immer erlauben“: exakte Befehlstexte (Tests, Analyse, Installation). */
  allowedCommands?: string[]
  /** UMSETZUNG: Zielzweig, Einwilligung zum Zusammenführen, Prüfbefehle. Fehlt = noch nicht gefragt. */
  implement?: ProjectImplement
  /**
   * REMOTE: Der Cloud-Server darf den Arbeits-Branch vor der Prüfung auf GitHub pushen (mit GitHub-Token auf
   * dem Server). Standard aus: ein Push kann GitHub Actions oder andere CI mit ungeprüftem Code starten.
   */
  remotePush?: boolean
  /** PROJEKTWISSEN: Hooks aus .claude/settings.json laufen lassen. Ab Werk aus, Einwilligung je Projekt. */
  hooks?: boolean
  /** PROJEKTWISSEN: Skills des Projekts, die bei jeder Aufgabe in diesem Projekt gelten. */
  standardSkills?: string[]
  /** ABLAGE: Arbeitsordner eines Teams (~/BaxOS/ablage/<team>), lokales Git ohne GitHub, direkt auf main, nie ausgeliefert. */
  ablage?: boolean
}

export interface ProjectInfo extends Project {
  exists: boolean
  branch: string
  clean: boolean
  dirty: number
  error?: string
  /** Teams, für die ein früheres Projekt gilt und dieses deshalb nicht. */
  shadowed: TeamId[]
  /** ORDNER WECHSELN: Das Projekt liegt im eigenen Klon von BaxOS (~/BaxOS/projects), nicht im Ordner von Thomas. */
  baxosKlon?: boolean
}

export interface TaskChanges {
  project: string
  repo?: string
  branch: string
  base: string
  note?: string
  files: { path: string; added: number; removed: number; binary?: boolean; untracked?: boolean; sensitive?: boolean }[]
  diff: string
  truncated: boolean
  uncommitted: number
  /** Push und Pull Request erst nach der Freigabe der Aufgabe. */
  approved: boolean
  pushed: boolean
  prUrl?: string
  tokenSet: boolean
  error?: string
  /** Ordner der Aufgabe (Arbeitskopie oder Projekt). */
  path?: string
  worktree?: boolean
  /** Commits, die noch auf keinem Server liegen. */
  unpushed?: number
  /** Arbeitskopie wurde entfernt. */
  removed?: boolean
  /** ABLAGE/ENTWURF: Darf diese Arbeit nach GitHub? false = kein Push-Knopf (Content, Design). Fehlt = wie bisher. */
  ausliefern?: boolean
}

export const ACCOUNT_IDS = ['instagram', 'tiktok', 'youtube', 'chatgpt', 'gemini'] as const
export type AccountId = (typeof ACCOUNT_IDS)[number]

export interface Account {
  label: string
  /** Profilname oder Adresse, nur als Hinweis für die Agents. */
  handle: string
  enabled: boolean
  teams: TeamId[]
}

export interface AccountInfo extends Account {
  id: AccountId
  /** false = Chrome-Verbindung aus, das Konto wirkt nicht. */
  chrome: boolean
}

/**
 * Termin aus Google Kalender. Zeitpunkte als ISO in UTC, Ganztägiges als Datum JJJJ-MM-TT
 * (Ende ausschließlich, wie bei Google und iCal).
 */
export interface CalEvent {
  id: string
  title: string
  start: string
  end: string
  allDay: boolean
  location?: string
  description?: string
  source: 'google' | 'ics'
  editable: boolean
}

/** Eingabe zum Anlegen oder Ändern, in Ortszeit. */
export interface EventInput {
  title: string
  date: string
  /** Letzter Tag bei mehrtägigen Terminen, sonst leer. */
  endDate?: string
  start?: string
  end?: string
  allDay: boolean
  location?: string
  description?: string
}

export interface CalendarStatus {
  /** iCal-Adresse hinterlegt. */
  ics: boolean
  /** Client-ID und Client-Secret hinterlegt. */
  client: boolean
  /** Mit Google angemeldet (Refresh-Token vorhanden): lesen und schreiben. */
  google: boolean
  tz: string
  secureStorage: boolean
}

export interface CalendarView {
  events: CalEvent[]
  source: 'google' | 'ics' | 'none'
  editable: boolean
  error?: string
  /** Stand des Zwischenspeichers bei iCal (ISO). */
  at?: string
}

export const RATIOS = { '9:16': '864x1536', '1:1': '1024x1024', '16:9': '1536x864', '4:5': '1024x1280', '3:2': '1536x1024' } as const
export type Ratio = keyof typeof RATIOS
export type ImageProviderId = 'chatgpt' | 'openai' | 'gemini' | 'chatgpt-browser' | 'gemini-browser'
export const IMAGE_PROVIDERS: Record<ImageProviderId, string> = { chatgpt: 'ChatGPT-Abo', openai: 'OpenAI-API', gemini: 'Gemini-API', 'chatgpt-browser': 'ChatGPT im Browser', 'gemini-browser': 'Gemini im Browser' }

export interface ImageJob {
  id: string
  prompt: string
  ratio: Ratio
  count: number
  provider: ImageProviderId
  /** „du“ oder die ID des Teams, das die Bilder angefordert hat. */
  source: string
  status: 'laeuft' | 'fertig' | 'fehler'
  error?: string
  cards: { id: string; asset: string }[]
  at: string
  /** Bausteine, die als Vorlage mitgingen. */
  blocks?: { id: string; name: string }[]
}

export interface ImageStatus {
  provider: ImageProviderId
  codexInstalled: boolean
  openaiKey: boolean
  openaiModel: string
  geminiKey: boolean
  geminiModel: string
  /** Browser-Anbieter: leer = wählbar, sonst der Satz, was fehlt. */
  browser: { 'chatgpt-browser': string; 'gemini-browser': string }
  usedToday: number
  dailyLimit: number
  agentsMayGenerate: boolean
  /** false = Zugangsdaten können auf diesem Rechner nicht verschlüsselt gespeichert werden. */
  secureStorage: boolean
}

export interface UsageEntry {
  at: string
  team: TeamId | 'system'
  model: string
  role?: Role
  inputTokens: number
  outputTokens: number
  cacheReadTokens: number
  cacheWriteTokens: number
  costUsd: number
}

export interface UsageSummary {
  inputTokens: number
  outputTokens: number
  cacheReadTokens: number
  costUsd: number
  runs: number
  byTeam: Record<string, { tokens: number; runs: number }>
}

export type AgentEvent =
  | { team: TeamId; chatId?: string; type: 'delta'; text: string }
  | { team: TeamId; chatId?: string; type: 'message'; message: ChatMessage }
  | { team: TeamId; chatId?: string; type: 'task'; task: Task }
  | { team: TeamId; type: 'idle' }

/** Ein Chat. Er gehört zu einem Team oder wartet beim Master darauf, dass du ein Team wählst. */
export interface ChatInfo {
  id: string
  /** Fehlt, solange der Master das Team noch nicht kennt. */
  team?: TeamId
  title: string
  createdAt: string
  /** Zeitpunkt der letzten Nachricht, danach sortiert die Seitenleiste. */
  updatedAt: string
  /** Zuletzt geöffnet oder beschrieben: „der zuletzt benutzte Chat“ eines Teams. */
  usedAt: string
  archived?: boolean
  /** true = Titel von dir gesetzt, er folgt nicht mehr der ersten Nachricht. */
  named?: boolean
  /** Neue Antwort, seit du den Chat zuletzt offen hattest. */
  unread?: boolean
  /** Wer das Team gewählt hat und warum. messageId zeigt auf die Zeile im Verlauf. */
  routed?: { by: 'regel' | 'modell' | 'du'; reason: string; messageId?: string }
  /** Auftrag, der auf die Wahl des Teams wartet. */
  pending?: string
  /** Der Master wählt gerade das Team. */
  routing?: boolean
}

/** Zustand eines Chats für Statuslampe und Vorleser. */
export type ChatLamp = 'arbeitet' | 'wartet' | 'eingereiht' | 'neu' | 'ruhig'

/** Chat mit Zustand, wie ihn Seitenleiste, Kopf und Warteschlange brauchen. */
export interface ChatView extends ChatInfo {
  state: ChatLamp
  /** Nachrichten dieses Chats in der Warteschlange seines Teams. */
  queued: QueuedMessage[]
  /** Die Ausführung hat begonnen: „Anderes Team“ heißt dann abbrechen und neu starten. */
  started: boolean
  /** Neue, noch nicht begonnene Todos von anderen Chats. */
  todos?: number
}

/** Ziel für „Neuer Chat“: ein Team oder der Master, der das Team wählt. */
export type ChatTarget = TeamId | 'master'

export interface NewChatResult {
  chatId: string
  team?: TeamId
  /** Der Master wählt noch (Modellaufruf läuft). */
  routing?: boolean
  error?: string
}

export interface NoteMeta {
  id: string
  title: string
  type: string
  team: string
  tags: string[]
  links: string[]
  excerpt: string
  /** Verdichtete Sitzungsnotiz im Archiv. Frontmatter archived: true. */
  archived?: boolean
}

export interface Note extends NoteMeta {
  body: string
  backlinks: string[]
}

/** Wahl im Eingabefeld des Chats. model überschreibt die Modellwahl von Fable, cards hängt Board-Karten an. */
export interface SendOptions {
  model?: Plan['modell']
  cards?: string[]
  /** Beim Chat abgelegte Datei-Anhänge. Nur der Main setzt das (chat:send), nie die Oberfläche (parseSendOptions lässt es weg). */
  files?: SavedFile[]
  // REMOTE: Umschalter „Lokal | Cloud“ im Eingabefeld des Coding-Chats.
  where?: 'lokal' | 'cloud'
  /** AUFTRAG: nur BaxOS selbst setzt das (auftrag_an_team), nie die Oberfläche (parseSendOptions lässt es weg). */
  auftragVon?: Task['auftragVon']
  /** Übergabe aus einem anderen Chat. Nur BaxOS selbst setzt das, nie die Oberfläche. */
  uebergabe?: Task['uebergabe']
  /** VERBESSERN: Arbeitskopie vom Branch des Videos statt vom Standard-Branch. Nur BaxOS selbst setzt das. */
  basis?: string
}

/** Kurzname für /befehle, wie bei Skills: klein, ohne Umlaute und Leerzeichen. */
export const slugify = (s: string): string =>
  s
    .toLowerCase()
    .replace(/ä/g, 'ae')
    .replace(/ö/g, 'oe')
    .replace(/ü/g, 'ue')
    .replace(/ß/g, 'ss')
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48)

/** Höchstzahl angehängter Board-Karten je Auftrag (reicht für 8 bis 10 Video-Referenzen). */
export const MAX_SEND_CARDS = 10

export interface BaxApi extends UiApi, HandoverApi, ImplementApi, CanvasApi, UpdateApi, WatchApi, CloudApi, RemoteApi, SkillImportApi, ProjektWissenApi, StudioApi, LeitplankenApi, MetaApi, UploadPostApi, RedaktionApi, RobloxAnsichtApi {
  platform: string
  /** Verlauf des zuletzt benutzten Chats des Teams. */
  history(team: TeamId): Promise<ChatMessage[]>
  /** Ohne chatId: in den zuletzt benutzten Chat des Teams. files sind Datei-Anhänge. Fehlersatz, wenn die Anhänge nicht passen, sonst ''. */
  send(team: TeamId, text: string, options?: Omit<SendOptions, 'files'> & { files?: OutgoingFile[] }, chatId?: string): Promise<string>
  /** Pfad einer gewählten oder gezogenen Datei, '' bei eingefügten Daten. */
  filePath(file: File): string
  /** „Zum Board hinzufügen“ an einer gesendeten Nachricht: legt den Anhang als Karte in den Eingang. Fehlersatz oder ''. */
  attachmentToBoard(path: string): Promise<string>
  /** Mit chatId bricht nur ab, wenn gerade die Aufgabe dieses Chats läuft. */
  cancel(team: TeamId, chatId?: string): Promise<void>
  /** ZWISCHENFRAGE: Frage an den Master zur laufenden Aufgabe des Chats. Die Antwort kommt als Zeile im Chat. Fehlersatz oder ''. */
  /** art 'aenderung': direkt als Änderung an das Team, ohne dass der Master entscheidet. */
  ask(team: TeamId, text: string, chatId: string, art?: 'aenderung'): Promise<string>
  /** ANHALTEN: Laufende Aufgabe des Chats anhalten, sie lässt sich später fortsetzen. Fehlersatz oder ''. */
  halt(team: TeamId, chatId: string): Promise<string>
  /** ANHALTEN: Angehaltene oder durch einen Neustart unterbrochene Aufgabe des Chats fortsetzen. Fehlersatz oder ''. */
  resume(team: TeamId, chatId: string): Promise<string>
  chats(): Promise<ChatView[]>
  chatHistory(chatId: string): Promise<ChatMessage[]>
  /** Jüngste Aufgabe des Chats. */
  chatTask(chatId: string): Promise<Task | null>
  newChat(text: string, target: ChatTarget): Promise<NewChatResult>
  renameChat(chatId: string, title: string): Promise<void>
  archiveChat(chatId: string, archived: boolean): Promise<void>
  /** Der sichtbare Chat (null = keiner). Er gilt als gelesen. */
  viewChat(chatId: string | null): Promise<void>
  /** Anderes Team: verschiebt vor Beginn der Ausführung, danach bricht es ab und startet im neuen Team neu. */
  moveChat(chatId: string, team: TeamId): Promise<string>
  onChatsChanged(cb: () => void): () => void
  onAgentEvent(cb: (e: AgentEvent) => void): () => void
  usageToday(): Promise<UsageSummary>
  notes(query: string): Promise<NoteMeta[]>
  note(id: string): Promise<Note | null>
  onVaultChanged(cb: () => void): () => void
  openVault(): Promise<void>
  busy(): Promise<TeamId[]>
  task(team: TeamId): Promise<Task | null>
  attention(): Promise<AttentionItem[]>
  onAttention(cb: () => void): () => void
  resolveAttention(id: string, action: string): Promise<void>
  graph(): Promise<GraphData>
  connectors(): Promise<ConnectorInfo[]>
  updateConnector(id: string, patch: { enabled?: boolean; teams?: TeamId[] | 'alle' }): Promise<void>
  /** Eigene Verbindung anlegen. Mit token: der Schlüssel, er geht direkt in die sichere Ablage. Antwort: Fehlermeldung oder ''. */
  addConnector(input: { label: string; url: string; header?: string; token?: string }): Promise<string>
  removeConnector(id: string): Promise<void>
  setSecret(name: string, value: string): Promise<string>
  images(): Promise<ImageJob[]>
  imageStatus(): Promise<ImageStatus>
  setImageSettings(patch: { provider?: ImageProviderId; dailyLimit?: number; agentsMayGenerate?: boolean }): Promise<void>
  /** Befehle aus der Menüleiste: Bereichsname, Team-ID oder „sidebar“. */
  onMenu(cb: (command: string) => void): () => void
  chatMarks(): Promise<ChatMark[]>
  markChat(url: string, title: string, color: MarkColor): Promise<ChatMark | null>
  unmarkChat(id: string): Promise<void>
  addChatRef(ref: { url: string; title: string; text?: string; color?: MarkColor }): Promise<Card | null>
  claudeArtifacts(wcId: number, chatUrl: string): Promise<{ key: string; title: string; saved: boolean }[]>
  claudeArtifactSave(wcId: number, chatUrl: string, key: string): Promise<string>
  generateImages(req: { prompt: string; ratio: Ratio; count: number; refCards: string[]; category: Category; blocks?: string[] }): Promise<string>
  onImagesChanged(cb: () => void): () => void
  openSettings(): Promise<void>
  cards(query: string, category: string): Promise<Card[]>
  addText(title: string, text: string, source: Card['source'], team?: TeamId): Promise<Card>
  addUrl(url: string): Promise<Card | null>
  addImage(name: string, data: ArrayBuffer, source: Card['source']): Promise<Card | null>
  updateCard(id: string, patch: Partial<Pick<Card, 'title' | 'note' | 'category' | 'tags' | 'referenz'>>): Promise<void>
  removeCard(id: string): Promise<void>
  /** Video, 3D-Modell oder Bild; die Art erkennt BaxOS am Inhalt. Gibt die Karte oder einen Fehlersatz zurück. */
  addFile(name: string, data: ArrayBuffer, source: Card['source'], extra?: { poster?: ArrayBuffer; ratio?: number }): Promise<Card | string>
  /** Große Datei (Video bis 2 GB) von der Platte, gestreamt. null = die Datei hat keinen Pfad (etwa eingefügt). */
  addFileFromDisk(file: File, source: Card['source'], extra?: { poster?: ArrayBuffer; ratio?: number }): Promise<Card | string | null>
  /** Eigenes Vorschaubild für Video, 3D-Modell oder Link. */
  setPoster(id: string, data: ArrayBuffer): Promise<Card | string>
  /** Mehrere Karten auf einmal: einordnen, in die Sammlung übernehmen oder verwerfen. */
  triageCards(ids: string[], action: 'keep' | 'discard', category?: Category): Promise<void>
  blocks(): Promise<Block[]>
  saveBlock(block: Partial<Block> & { name: string; kind: BlockKind }): Promise<Block | string>
  removeBlock(id: string): Promise<void>
  /** 3D-Datei einer Karte öffnen: in Blender (oder dem Standardprogramm) oder im Ordner zeigen. Fehlersatz oder ''. */
  openModel(id: string, how: 'open' | 'folder'): Promise<string>
  /** Inhalt eines 3D-Modells aus dem Board für die 3D-Ansicht. */
  modelBytes(id: string): Promise<{ ext: string; bytes: Uint8Array } | null>
  /** Womit „Öffnen“ eine 3D-Datei öffnet. */
  modelOpener(): Promise<'blender' | 'standard'>
  /** 3D: Szenen aus Blender, öffnen in Blender oder im Ordner zeigen (Fehlertext oder leer). */
  blenderScenes(): Promise<BlenderScene[]>
  blenderOpen(id: string, how: 'blender' | 'folder'): Promise<string>
  /** 3D: Board öffnen, Reiter 3D, Szene gewählt (aus dem Chat). */
  onBoardScene(cb: (sceneId: string) => void): () => void
  artifact(id: string, version?: number): Promise<ArtifactView | null>
  onBoardChanged(cb: (openedCardId?: string) => void): () => void
  skills(): Promise<SkillInfo[]>
  skillBody(team: TeamId, slug: string, version?: string): Promise<string>
  skillRollback(team: TeamId, slug: string, version: string): Promise<void>
  /** Entfernt einen Skill aus genau diesem Team (Papierkorb). '' oder ein Fehlertext. */
  skillRemove(team: TeamId, slug: string): Promise<string>
  workflows(): Promise<Workflow[]>
  saveWorkflow(team: TeamId, name: string, taskId?: string): Promise<Workflow | null>
  /** input: Text für {{eingabe}} oder Werte je Platzhalter. */
  runWorkflow(id: string, team: TeamId, input: string | Record<string, string>): Promise<string>
  removeWorkflow(id: string): Promise<void>
  suggestions(): Promise<Suggestion[]>
  decideSuggestion(id: string, accept: boolean): Promise<void>
  onLibraryChanged(cb: () => void): () => void
  /** Aus der rechten Leiste: Karte im Board öffnen oder zu „Skills und Lernen“ springen. */
  openInApp(target: { kind: 'card'; id: string } | { kind: 'skills' } | { kind: 'scene'; id: string }): Promise<void>
  learnText(team: TeamId | 'shared', title: string, text: string): Promise<string>
  /** MERKSÄTZE: alle Merksätze der Teams, ändern und löschen. */
  merksaetze(): Promise<MerksatzInfo[]>
  merksatzAendern(id: string, patch: { stichwort?: string; regel?: string }): Promise<MerksatzInfo | null>
  merksatzLoeschen(id: string): Promise<boolean>
  learnFile(team: TeamId | 'shared'): Promise<string>
  onLearnStatus(cb: (status: string) => void): () => void
  motion(): Promise<MotionBoard[]>
  saveMotion(board: MotionBoard): Promise<void>
  removeMotion(id: string): Promise<void>
  runMotion(id: string, team: TeamId): Promise<string>
  projects(): Promise<ProjectInfo[]>
  /** Gibt eine Fehlermeldung zurück oder ''. */
  connectRepo(repo: string): Promise<string>
  connectFolder(): Promise<string>
  updateProject(id: string, patch: { teams?: TeamId[]; mode?: 'chat' | 'worktree' | 'direkt'; remotePush?: boolean }): Promise<void>
  removeProject(id: string): Promise<void>
  /** ORDNER WECHSELN: Projekt auf einen anderen lokalen Klon desselben Repos umstellen, Einstellungen bleiben. */
  changeProjectFolder(id: string): Promise<{ ok: boolean; text: string }>
  /** ABLAGE: eigene Ablage für ein Team einrichten und dorthin umziehen (Content). */
  setupAblage(team: TeamId): Promise<{ ok: boolean; text: string }>
  taskChanges(team: TeamId, taskId?: string): Promise<TaskChanges | null>
  pushTask(team: TeamId, taskId?: string): Promise<string>
  pullRequest(team: TeamId, taskId?: string): Promise<string>
  accounts(): Promise<AccountInfo[]>
  updateAccount(id: AccountId, patch: { enabled?: boolean; handle?: string; teams?: TeamId[] }): Promise<void>
  calendarStatus(): Promise<CalendarStatus>
  calendarList(fromMs: number, toMs: number, force?: boolean): Promise<CalendarView>
  /** Gibt eine Fehlermeldung zurück oder ''. */
  calendarCreate(input: EventInput): Promise<string>
  calendarUpdate(id: string, input: EventInput): Promise<string>
  calendarDelete(id: string): Promise<string>
  calendarConnect(): Promise<string>
  calendarDisconnect(): Promise<void>
  onCalendarChanged(cb: () => void): () => void
  editorStatus(): Promise<{ found: boolean }>
  openProjectInEditor(id: string): Promise<string>
  openTaskInEditor(team: TeamId, file?: string, line?: number, taskId?: string): Promise<string>
  removeWorktree(team: TeamId, confirmed: boolean, taskId?: string): Promise<string>
  teamProject(team: TeamId): Promise<{ name: string; mode: 'chat' | 'worktree' | 'direkt' } | null>
  /** LIEFERN: alte, schon zusammengeführte Arbeitskopien und Branches baxos/… entfernen. Gibt einen Satz zurück. */
  cleanupProject(id: string): Promise<string>
  /** Wartende Nachricht aus der Warteschlange eines Teams nehmen. */
  unqueue(team: TeamId, id: string): Promise<void>
  /** „Für dieses Projekt immer erlauben“ für einen Befehl widerrufen. */
  revokeCommand(projectId: string, command: string): Promise<void>
  startDebug(team: TeamId, report: { fehler: string; schritte: string; erwartet: string }): Promise<string>
}

/** Nachrichten zwischen Main-Prozess und Agent-Worker. */
export interface RunRequest {
  type: 'run'
  runId: string
  model: string
  systemPrompt: string
  prompt: string
  /** Eingebaute Werkzeuge, z. B. Read, Glob, Grep. Leer = reine Textantwort. */
  tools: string[]
  cwd: string
  vaultDir: string
  sessionId?: string
  maxTurns: number
  stream: boolean
  mcpServers?: Record<string, unknown>
  extraArgs?: Record<string, string | null>
  /** Regex-Quelle je MCP-Server: Werkzeuge mit passendem Namen laufen ohne Rückfrage. */
  autoAllow?: Record<string, string>
  /** MCP-Server, bei denen nur autoAllow ohne Rückfrage läuft (feste Verbindungen wie Roblox Studio). */
  nurListe?: string[]
  /** Lese-Liste der Chrome-Erweiterung (Regex-Quelle). Alles andere dort braucht eine Freigabe. */
  chromeAllow?: string
  /** Rechte für eingebaute Werkzeuge (Read, Glob, Grep, Edit, Write, Bash). */
  roots?: { read: string[]; write: string[] }
  /** true = der Lauf bekommt die BaxOS-Werkzeuge für Board und Artifacts. */
  boardTools?: boolean
  extraDirs?: string[]
  /** Kostengrenze des Laufs in US-Dollar (maxBudgetUsd im SDK). */
  maxBudgetUsd?: number
  /** 3D: der Lauf bekommt die Blender-Werkzeuge (nur das 3D-Team). */
  blender?: boolean
  /** ANHALTEN: Fehlt die Sitzung sessionId in cwd, läuft der Lauf ohne Fortsetzen mit diesem Prompt. */
  fallbackPrompt?: string
  /** PROJEKTWISSEN: Ausführer im Projekt. Lädt CLAUDE.md, Regeln, Skills, Agenten und Befehle; Projekt-Hooks nur mit Einwilligung. */
  projekt?: { hooks: boolean; programme?: string[]; hookProgramme?: boolean; ueberschreiben?: Record<string, unknown> }
  /** TERMINAL-KONTEXT: Einstellungen wie im Terminal (user, project, local) mit Plugins und Skills aus ~/.claude. Fehlt: keine Dateien. */
  kontext?: boolean
  /** TERMINAL-KONTEXT: false = eigener Systemprompt ohne Preset claude_code (reine Hilfsläufe). Fehlt: Preset mit angehängtem Text. */
  preset?: boolean
}

export type WorkerRequest = RunRequest | { type: 'cancel' } | { type: 'permission-reply'; permId: string; allow: boolean } | { type: 'rpc-reply'; rpcId: string; result: string }

export type WorkerEvent =
  | { type: 'delta'; runId: string; text: string }
  /** ZWISCHENFRAGE: ein Werkzeugaufruf mit kurzem Hinweis (Datei, Befehl), für das Lagebild des Masters. */
  | { type: 'tool'; runId: string; name: string; hint: string; id?: string }
  | { type: 'tool-fehler'; runId: string; id: string }
  /** ERST ANTWORTEN: Text des Agenten, nach dem er weiterarbeitet. Der letzte Text eines Laufs kommt mit done. */
  | { type: 'zwischentext'; runId: string; text: string }
  /** ANHALTEN: Sitzung des Laufs, sobald das SDK sie meldet. resumed = eine vorhandene Sitzung wird fortgesetzt. */
  | { type: 'session'; runId: string; sessionId: string; resumed: boolean }
  | { type: 'permission'; runId: string; permId: string; tool: string; input: string; kind: 'bash' | 'chrome' | 'mcp'; key: string; reason?: string; sonder?: 'veroeffentlichen' | 'loeschen' | 'token' | 'unklar' | null }
  | { type: 'rpc'; runId: string; rpcId: string; method: string; params: Record<string, unknown> }
  | { type: 'done'; runId: string; text: string; sessionId: string; usage: Omit<UsageEntry, 'at' | 'team' | 'role'>[]; tools?: string[]; stopped?: 'budget' | 'turns'; skills?: string[]; reads?: string[] }
  | { type: 'error'; runId: string; message: string }
  /** PROJEKTWISSEN: was das SDK beim Start im Projekt geladen hat (Namen aus der init-Meldung). */
  | { type: 'wissen'; runId: string; skills: string[]; agents: string[]; commands: string[]; mcp: string[] }
