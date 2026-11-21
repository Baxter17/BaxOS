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
  health(): Promise<HealthReport>
  voiceStatus(): Promise<VoiceStatus>
  setVoice(patch: { route?: VoiceRoute; openaiModel?: string }): Promise<void>
  /** WAV, mono, 16 kHz. Der Ton wird nach der Erkennung gelöscht. */
  transcribe(wav: ArrayBuffer): Promise<VoiceResult>
  micAccess(): Promise<MicAccess>
}
