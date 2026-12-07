/*
 * Typen für den Canvas im Referenz-Board und die Design-Systeme. Eigene Datei, damit types.ts nur
 * eine Zeile dafür braucht (BaxApi erweitert CanvasApi).
 */
import type { TeamId } from './types'

/** Zustand eines Elements: Entwurf, von Thomas freigegeben, im Code umgesetzt. */
export type ElementState = 'entwurf' | 'freigegeben' | 'umgesetzt'
export const ELEMENT_STATES: ElementState[] = ['entwurf', 'freigegeben', 'umgesetzt']
export const STATE_LABEL: Record<ElementState, string> = { entwurf: 'Entwurf', freigegeben: 'Freigegeben', umgesetzt: 'Umgesetzt' }

/** Wer eine Fassung geschrieben hat: Thomas („du“) oder ein Team. */
export type Author = 'du' | TeamId

/** Art eines spielbaren Claude-Artifacts. laufzeit = Code kam per Nachricht von claude.ai und wird nachgespielt. */
export type PlayKind = 'html' | 'react' | 'design' | 'laufzeit'

/**
 * Spielbares Paket einer Fassung: vollständiges Dokument mit Skripten, abgelegt unter spielbar/<id>.html
 * und ausgeliefert über bax-canvas://play/<id>. html und css der Fassung bleiben die lesbare Momentaufnahme.
 */
export interface PlayRef {
  /** SHA-256 des Pakets (64 Hex-Zeichen). */
  id: string
  bytes: number
  kind: PlayKind
  /** Erkannte Bildschirme (Name, „(sichtbar)“ für den beim Import gezeigten). */
  screens?: string[]
}

export interface CanvasVersion {
  n: number
  html: string
  css: string
  w: number
  h: number
  by: Author
  at: string
  /** Kurzer Vermerk, z. B. „Text geändert“ oder „Rückgängig“. */
  label?: string
  /** Spielbar importiert: das Paket dieser Fassung. */
  play?: PlayRef
}

/** Angeheftete Notiz an einer Stelle des Elements (Anteile 0 bis 1 von Breite und Höhe). */
export interface CanvasPin {
  id: string
  x: number
  y: number
  text: string
  by: Author
  at: string
  done?: boolean
}

/**
 * Herkunft eines Bildes oder anderen Assets im Element. Beim Anlegen und Ändern festgehalten,
 * nie nachträglich geraten. Ohne bekannte Quelle: kind 'unbekannt'.
 */
export interface AssetSource {
  /** Dateiname im Asset-Ordner oder „data:“ mit Kurzkennung bei eingebetteten Bildern. */
  ref: string
  kind: 'karte' | 'baustein' | 'erzeugt' | 'hand' | 'eingebettet' | 'unbekannt'
  /** Board-Karte, aus der die Datei stammt. */
  cardId?: string
  /** Herkunft der Karte: x, reddit, pinterest, mobbin oder die Adresse. */
  cardOrigin?: string
  cardTitle?: string
  blockId?: string
  blockName?: string
  /** Bei erzeugten Bildern: Bilddienst, soweit bekannt. */
  provider?: string
  /** Wer es eingefügt hat und in welcher Aufgabe. */
  by: Author
  taskId?: string
  at: string
}

/** Wovon das Element abstammt. */
export interface ElementOrigin {
  /** neu = frei angelegt, nachbau = aus einem Bildschirmfoto, variante = Duplikat eines Elements. */
  kind: 'neu' | 'nachbau' | 'variante'
  by: Author
  /** Referenz-Karte, aus der nachgebaut wurde. */
  fromCard?: string
  fromCardTitle?: string
  /** Element, von dem dies eine Variante ist. */
  variantOf?: string
  variantOfName?: string
}

export interface CanvasElement {
  id: string
  pageId: string
  name: string
  x: number
  y: number
  /** Größe der aktuellen Fassung, hier zum schnellen Lesen gespiegelt. */
  w: number
  h: number
  state: ElementState
  /** Design-System, dessen Tokens im Rahmen gelten. */
  systemId?: string
  /** Teil des Design-Systems (Komponente), zählt nur im Zustand „freigegeben“ oder „umgesetzt“. */
  component?: boolean
  note: string
  pins: CanvasPin[]
  versions: CanvasVersion[]
  /** Letzte Fassung, die ein Team gelesen oder geschrieben hat, je Team. */
  seen: Partial<Record<TeamId, number>>
  origin: ElementOrigin
  assets: AssetSource[]
  /** Aufgabe und Chat, in denen das Element entstand oder zuletzt bearbeitet wurde. */
  task?: { id: string; team: TeamId; chatId?: string }
  /** „Umsetzen lassen“ wurde ausgelöst: Team und Zeitpunkt. */
  implementing?: { team: TeamId; at: string }
  createdAt: string
  updatedAt: string
}

export interface CanvasPage {
  id: string
  name: string
  systemId?: string
  createdAt: string
}

/** Kurzform für Listen: ohne Fassungsverlauf. */
export type ElementSummary = Omit<CanvasElement, 'versions'> & { version: CanvasVersion; count: number; lastBy: Author; lastAt: string }

export type TokenType = 'farbe' | 'abstand' | 'radius' | 'schriftgroesse' | 'schriftgewicht' | 'schrift' | 'schatten' | 'sonstiges'
export const TOKEN_LABEL: Record<TokenType, string> = { farbe: 'Farben', abstand: 'Abstände', radius: 'Rundungen', schriftgroesse: 'Schriftgrößen', schriftgewicht: 'Schriftgewichte', schrift: 'Schriften', schatten: 'Schatten', sonstiges: 'Sonstiges' }

/** Art der Quelle: Flutter, CSS, Token-JSON (W3C) oder ein Claude-Design-System. */
export type TokenFileKind = 'dart' | 'css' | 'json' | 'claude'

export interface DesignToken {
  /** Name als CSS-Variable ohne „--“, z. B. „primary“ oder „space-4“. */
  name: string
  type: TokenType
  /** CSS-Wert, z. B. „#1E88E5“, „16px“, „600“. */
  value: string
  /** Name in der Quelldatei, z. B. „DesignTokens.primary“. */
  source?: string
  /** Wofür der Token gedacht ist (aus der Quelle, etwa „Seitenhintergrund“). */
  usage?: string
}

export interface DesignSystem {
  id: string
  name: string
  tokens: DesignToken[]
  /** Kurze Liste in Markdown: was gilt, was nie. */
  rules: string
  /** Aus einer Projektdatei übernommen: Pfad, Art und Prüfsumme bei der Übernahme. */
  source?: { kind: TokenFileKind; path: string; hash: string; at: string; projectId?: string }
  /** Standard für dieses Projekt. */
  projectId?: string
  standard?: boolean
  createdAt: string
  updatedAt: string
}

export interface DesignSystemView extends DesignSystem {
  /** Die Quelldatei hat sich seit der Übernahme geändert (oder fehlt). */
  stale?: 'geaendert' | 'fehlt'
  components: { id: string; name: string; pageId: string }[]
}

/** Ein Wert im Element, der nicht aus dem Design-System stammt. */
export interface OffSystemValue {
  /** CSS-Eigenschaft, z. B. „color“ oder „padding“. */
  prop: string
  value: string
  /** Wo: „css“ oder der Pfad des Teils im HTML. */
  where: 'css' | 'html'
  /** Nächster Token derselben Art, wenn es einen gibt. */
  nearest?: { name: string; value: string }
}

export interface CanvasState {
  pages: CanvasPage[]
  elements: ElementSummary[]
}

export interface DraftAnswerInput {
  itemId: string
  action: 'approve' | 'change' | 'mine' | 'skip'
  text?: string
}

/** Eine Änderung von Hand am Element. Jede erzeugt eine Fassung mit Urheber „du“ (außer Lage und Notiz). */
export interface ElementPatch {
  name?: string
  x?: number
  y?: number
  w?: number
  h?: number
  html?: string
  css?: string
  state?: ElementState
  systemId?: string | null
  component?: boolean
  note?: string
  label?: string
  /** Neu eingefügte Assets mit Quelle (zum Beispiel ein Bild aus einer Board-Karte). */
  assets?: { ref: string; cardId?: string }[]
  /** Nur aus dem Hauptprozess (Import): spielbares Paket setzen (null entfernt es). */
  play?: PlayRef | null
}

export interface CanvasApi {
  canvasState(): Promise<CanvasState>
  canvasElement(id: string): Promise<CanvasElement | null>
  canvasAddPage(name: string): Promise<CanvasPage | string>
  canvasRenamePage(id: string, name: string, systemId?: string | null): Promise<void>
  canvasRemovePage(id: string, force?: boolean): Promise<string>
  canvasAdd(pageId: string, input: { name: string; html: string; css: string; w: number; h: number; x?: number; y?: number; systemId?: string }): Promise<CanvasElement | string>
  canvasUpdate(id: string, patch: ElementPatch): Promise<CanvasElement | string>
  canvasDuplicate(id: string): Promise<CanvasElement | string>
  canvasRemove(id: string): Promise<void>
  canvasPin(id: string, pin: { x: number; y: number; text: string }): Promise<CanvasElement | string>
  canvasPinDone(id: string, pinId: string, done: boolean): Promise<void>
  /** Unterschied, wie ein Team ihn sieht: zur letzten Fassung dieses Teams. */
  canvasTeamDiff(id: string, team: TeamId): Promise<string>
  canvasCopy(text: string): Promise<void>
  /** Kopiert einen Bereich des Fensters (in CSS-Pixeln) als Bild in die Zwischenablage. '' oder Fehlersatz. */
  canvasCopyImage(rect: { x: number; y: number; width: number; height: number }): Promise<string>
  /** „Umsetzen lassen“ ausgelöst: Elemente merken sich Team und Zeitpunkt. */
  canvasMarkImplementing(ids: string[], team: TeamId): Promise<void>
  canvasAsTemplate(id: string): Promise<string>
  onCanvasChanged(cb: () => void): () => void
  onCanvasReveal(cb: (elementId: string) => void): () => void
  canvasReveal(elementId: string): Promise<void>
  draftAnswer(input: DraftAnswerInput): Promise<string>
  /** „Ohne Entwurf“ für die laufende Aufgabe eines Teams. */
  draftExempt(team: TeamId): Promise<string>
  designSystems(): Promise<DesignSystemView[]>
  designSave(input: Partial<DesignSystem> & { name: string }): Promise<DesignSystem | string>
  designRemove(id: string): Promise<void>
  /** Übernimmt Tokens aus einem verbundenen Projekt (DesignTokens.dart oder tokens.css). */
  /** file: beliebiger Pfad (Dateiauswahl), rel: Datei im Projekt (aus designCandidates). */
  designImport(input: { systemId?: string; projectId?: string; file?: string; rel?: string; name?: string }): Promise<DesignSystem | string>
  /** Gezogene Datei oder gezogener Ordner (etwa ein heruntergeladenes Claude-Design-System). */
  designImportDropped(file: File, systemId?: string): Promise<DesignSystem | string>
  /** Token-Dateien im Projekt, beste zuerst. */
  designCandidates(projectId: string): Promise<{ file: string; rel: string }[]>
  designPickFile(): Promise<string | null>
}
