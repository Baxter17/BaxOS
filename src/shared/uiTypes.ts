/** Typen für Selbsttest und Diktat. Eigene Datei, damit types.ts nur eine Zeile dafür braucht. */

export type CheckState = 'ok' | 'fehlt' | 'unbekannt'

export interface HealthItem {
  id: 'claude' | 'git' | 'codex' | 'whisper' | 'code'
  label: string
  state: CheckState
  /** Ein Satz in Alltagssprache: was los ist und was zu tun ist. */
  detail: string
}

export interface HealthReport {
  at: string
  items: HealthItem[]
  /** Suchpfad beim Start aus der Anmelde-Shell übernommen (macOS, Linux). */
  path: 'uebernommen' | 'ergaenzt' | 'unveraendert'
}

/** auto = lokal, wenn Whisper da ist, sonst OpenAI. */
export type VoiceRoute = 'auto' | 'lokal' | 'openai'

export interface VoiceStatus {
  route: VoiceRoute
  /** Weg, der beim nächsten Diktat genommen wird, oder null mit dem Grund in missing. */
  active: 'lokal' | 'openai' | null
  missing: string
  whisper: boolean
  openaiKey: boolean
  openaiModel: string
  language: string
}

export type VoiceResult = { text: string } | { error: string; action?: 'connections' }

export interface MicAccess {
  ok: boolean
  /** Bei verweigertem Zugriff: wo man ihn im System wieder einschaltet. */
  hint: string
}

export interface UiApi {
  /** Fehler beim Zeichnen einer Ansicht ins Absturzprotokoll. */
  uiFehler(wo: string, text: string): Promise<void>
  health(): Promise<HealthReport>
  voiceStatus(): Promise<VoiceStatus>
  setVoice(patch: { route?: VoiceRoute; openaiModel?: string }): Promise<void>
  /** WAV, mono, 16 kHz. Der Ton wird nach der Erkennung gelöscht. */
  transcribe(wav: ArrayBuffer): Promise<VoiceResult>
  micAccess(): Promise<MicAccess>
  /** Startet die offizielle Anmeldung von Claude Code (Browser). Gibt '' oder einen Fehlertext zurück. */
  claudeLogin(): Promise<string>
  /** Bricht eine laufende Anmeldung ab. */
  claudeLoginCancel(): Promise<void>
  roleModels(): Promise<RoleModels>
  /** Gibt '' oder einen Fehlertext zurück. */
  setRoleModel(role: keyof RoleModels, model: string): Promise<string>
  /** Wie BaxOS dich nennt, '' ohne Namen. */
  /** Budget je Aufgabe: knapp, normal oder großzügig. */
  budgetLevel(): Promise<'knapp' | 'normal' | 'gross'>
  setBudgetLevel(level: 'knapp' | 'normal' | 'gross'): Promise<'knapp' | 'normal' | 'gross'>
  /** Ab so vielen Token braucht eine Aufgabe eine eigene Freigabe. */
  tokenSchwelle(): Promise<number>
  setTokenSchwelle(n: number): Promise<number>
  autoApprove(): Promise<boolean>
  /** Auto-Modus der Freigaben (Standard an). */
  autoModus(): Promise<boolean>
  setAutoModus(on: boolean): Promise<boolean>
  /** Prüfung und Kritik nach jeder Aufgabe (Standard aus). */
  review(): Promise<boolean>
  setReview(on: boolean): Promise<boolean>
  /** TERMINAL-KONTEXT: Standard-Skills für Coding und was davon installiert gefunden wurde. */
  codingSkills(): Promise<CodingSkillsStand>
  setCodingSkills(list: string[] | string): Promise<CodingSkillsStand>
  figmaSet(): Promise<boolean>
  /** Ist ein Blendkit-Schlüssel (Full-Plan) hinterlegt? Ohne gibt es nur kostenlose Bauteile. */
  blendkitSet(): Promise<boolean>
  /** Figma-Bibliotheken (Kit-Dateien) für figma_elemente; anzahl = Bauteile im Verzeichnis, null = noch nicht gelesen. */
  figmaBibliotheken(): Promise<{ name: string; key: string; anzahl: number | null }[]>
  figmaBibliothekAdd(link: string): Promise<{ ok: boolean; text: string }>
  figmaBibliothekRemove(key: string): Promise<boolean>
  videoStatus(): Promise<VideoStatus>
  /** VERBESSERN: Video-Karte mit Wünschen zurück an Kritiker und Team. */
  videoVerbessern(cardId: string, wuensche: string): Promise<{ chatId: string; team: string } | { fehler: string }>
  videoSet(patch: { voice?: string; ffmpeg?: string }): Promise<VideoStatus | string>
  /** VIDEO-EDITOR */
  videoSkripte(): Promise<VideoSkript[]>
  videoSkriptSave(input: { id?: string; titel: string; text: string; notiz?: string }): Promise<VideoSkript | string>
  videoSkriptRemove(id: string): Promise<boolean>
  onVideoSkripteChanged(cb: () => void): () => void
  videoCanvasElements(): Promise<EditorCanvasElement[]>
  /** Vorschaubild eines Canvas-Elements als data-URL (JPEG), null bei Fehler. */
  videoCanvasThumb(id: string): Promise<string | null>
  /** Canvas-Element (oder Ausschnitt in Element-Pixeln) als Bild-Karte. Gleiche Fassung = gleiche Karte. */
  videoScreen(input: { element: string; ausschnitt?: { x: number; y: number; w: number; h: number } }): Promise<{ id: string; asset: string; name: string } | string>
  /** Rendert ein Drehbuch aus dem Editor. Antwort: Ergebnis-Satz („Video im Board abgelegt. Karte: <id> …“ oder Fehler). */
  videoRender(drehbuch: import('./video').Drehbuch): Promise<string>
  onVideoProgress(cb: (text: string) => void): () => void
  /** KLANG: zwei Musik-Varianten bei ElevenLabs erzeugen (auf dem Klang-Baustein der Marke). Fehlersatz oder die Varianten. */
  videoKlangVarianten(input: { beschreibung: string; dauer: number }): Promise<{ id: string; dauer: number }[] | string>
  /** Klang-Baustein der Marke (Content-Team): Name und kurzer Text als Vorschlag für die Beschreibung, null ohne. */
  videoKlangMarke(): Promise<{ name: string; text: string } | null>
  videoVorlagen(): Promise<VideoVorlage[]>
  videoVorlageSave(v: VideoVorlage): Promise<VideoVorlage[]>
  videoVorlageRemove(name: string): Promise<VideoVorlage[]>
  setAutoApprove(on: boolean): Promise<boolean>
  userName(): Promise<string>
  /** Speichert den Namen (leer löscht ihn) und gibt den bereinigten Namen zurück. */
  setUserName(name: string): Promise<string>
}

/** Modell je Rolle, wie in settings.json unter models. */
export interface RoleModels {
  orchestrator: string
  executorDefault: string
  executorHeavy: string
  analyzer: string
  critic: string
}

/** VIDEO: Zustand des Renders (videoTool.ts). */
/** VORGABEN: Format eines Skripts. Fehlt es, ist es ein Reel. */
export type SkriptFormat = 'reel' | 'beitrag' | 'karussell' | 'story'
export const SKRIPT_FORMATE: SkriptFormat[] = ['reel', 'beitrag', 'karussell', 'story']
export const SKRIPT_FORMAT_NAME: Record<SkriptFormat, string> = { reel: 'Reel', beitrag: 'Beitrag', karussell: 'Karussell', story: 'Story' }

/** VIDEO-EDITOR: ein Skript im Reiter „Skripte“ (eine Zeile pro Szene). */
export interface VideoSkript {
  id: string
  titel: string
  text: string
  /** 'du' oder die Team-ID, die es abgelegt hat. */
  von: string
  notiz?: string
  /** VORGABEN: Reel (Standard), Beitrag, Karussell oder Story. Beiträge sind Text und Bild, kein Video. */
  format?: SkriptFormat
  erstellt: number
  geaendert: number
}

/** Gespeicherte Stil-Vorlage des Editors. */
export interface VideoVorlage {
  name: string
  stil: import('./videoEditor').EditorStil
}

/** Canvas-Element für die Screen-Auswahl im Editor. */
export interface EditorCanvasElement {
  id: string
  name: string
  seite: string
  w: number
  h: number
}

export interface VideoStatus {
  ffmpeg: string | null
  key: boolean
  voice: string
  configuredFfmpeg: string
  busy: string | null
}

/** TERMINAL-KONTEXT: Standard-Skills für Coding (Einstellungen). */
export interface CodingSkillsStand {
  list: string[]
  gefunden: { name: string; aufruf: string; quelle: string }[]
}
