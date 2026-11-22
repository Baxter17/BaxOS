/** Stand der kleinen Updates ohne Installer (src/main/updater.ts). */
export interface UpdateInfo {
  current: string
  latest?: string
  state: 'aktuell' | 'verfuegbar' | 'bereit' | 'installer' | 'fehler'
  message?: string
  url?: string
  rolledBack?: string
}

export interface UpdateApi {
  /** Sieht nach, ob es eine neuere Fassung gibt. */
  updateCheck(): Promise<UpdateInfo>
  /** Lädt das Update und legt es für den nächsten Start bereit. */
  updateDownload(): Promise<UpdateInfo>
  /** Startet BaxOS neu; dabei wird ein bereitliegendes Update eingesetzt. */
  updateRestart(): Promise<void>
  /** Öffnet die Seite mit dem Installer im Browser. */
  updateOpenPage(): Promise<void>
}
