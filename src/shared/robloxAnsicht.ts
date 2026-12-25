/** ROBLOX-ANSICHT: aktuellen Stand von main bauen und in Roblox Studio öffnen (src/main/robloxAnsicht.ts). */
export interface AnsichtZustand {
  /** Was gerade läuft, etwa „Holt den Stand von GitHub“. Fehlt = es läuft nichts. */
  schritt?: string
  /** Ergebnis des letzten Laufs. */
  offen?: { branch: string; sha: string; titel: string; at: string; hinweis?: string }
  fehler?: string
}

export interface RobloxAnsichtApi {
  robloxAnsicht(): Promise<AnsichtZustand>
  /** Startet das Öffnen. Läuft schon eins, passiert nichts Zweites. Das Ergebnis kommt über onRobloxAnsicht. */
  robloxAnsichtOeffnen(): Promise<AnsichtZustand>
  /** Hinweis zum letzten Lauf schließen. */
  robloxAnsichtSchliessen(): Promise<void>
  onRobloxAnsicht(cb: (z: AnsichtZustand) => void): () => void
}
