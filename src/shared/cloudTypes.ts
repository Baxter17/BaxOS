/** Cloud-Eingang (Vercel): Stand für Verbindungen und Board (src/main/cloud.ts). Enthält nie Geheimnisse. */
export interface CloudStatus {
  /** Eingerichtet: Adresse und Schlüssel sind da. */
  configured: boolean
  /** Adresse der Seite, z. B. https://baxos-cloud.vercel.app */
  url?: string
  /** Vercel-Token gespeichert (für Neu ausrollen und Schlüssel erneuern). */
  tokenSet: boolean
  /** Einrichtung oder Ausrollen läuft gerade: aktueller Schritt. */
  working?: string
  /** Letzter Fehler der Einrichtung. */
  setupError?: string
  syncing: boolean
  /** ISO-Zeit des letzten erfolgreichen Abgleichs. */
  lastSync?: string
  /** Letzter Fehler beim Abgleich (offline, Schlüssel passt nicht …). */
  lastError?: string
  /** Karten im Eingang, die aus der Cloud kamen. */
  newInInbox: number
  /** Beim letzten Import abgelehnte Dateien (Grund). */
  rejected: string[]
  /** Board-Auszug zuletzt hochgeladen. */
  boardAt?: string
  /** Zuletzt angekommene Karten vom Handy (für die kurze Meldung). */
  arrived?: { count: number; at: string }
  /** Die ausgerollte Cloud ist älter als dieses BaxOS (kein Änderungsmarker): einmal „Neu ausrollen“. */
  outdated?: boolean
  /**
   * Auf Vercel läuft eine andere Fassung der Cloud-Dateien als in diesem BaxOS (nach einem Update). Mit Token rollt
   * BaxOS einmal von selbst neu aus, sonst oder bei einem Fehler zeigt die Zeile „Neu ausrollen“.
   */
  stale?: boolean
}

export interface CloudApi {
  cloudStatus(): Promise<CloudStatus>
  /** Richtet alles bei Vercel ein. Ohne Token: das gespeicherte. Gibt einen Fehlersatz oder '' zurück. */
  cloudSetup(token?: string): Promise<string>
  cloudRedeploy(): Promise<string>
  /** Neuer Schlüssel: alte Geräte sind danach entkoppelt. */
  cloudRotate(): Promise<string>
  /**
   * Leert den Board-Auszug in der Cloud, sperrt gekoppelte Geräte aus (mit Vercel-Token) und vergisst Adresse,
   * Schlüssel und Token auf diesem Rechner. Das Vercel-Projekt bleibt. '' = gesperrt, sonst der Hinweis, was offen bleibt.
   */
  cloudDisconnect(): Promise<string>
  cloudSyncNow(): Promise<CloudStatus>
  /** Kopplungs-Link mit Schlüssel, nur für QR-Code und Kopieren. */
  cloudPairLink(): Promise<string>
  /** Bilder, für die BaxOS noch ein Vorschaubild braucht (Asset-Namen). */
  cloudThumbJobs(): Promise<string[]>
  cloudThumbSource(asset: string): Promise<Uint8Array | null>
  cloudThumbPut(asset: string, jpeg: ArrayBuffer | null): Promise<void>
  onCloudChanged(cb: () => void): () => void
}
