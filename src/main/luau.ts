import type { Sonder } from './anfrageFreigabe'

/*
 * execute_luau in Roblox Studio: Welche Skripte wirken sicher nur im offenen Place? Nur die laufen ohne Karte.
 * Netz, Datenspeicher, Veröffentlichen und Löschen bekommen ihre eigene Freigabe, alles Undurchsichtige bleibt „unklar“.
 */

const RAUS = /\b(HttpService|RequestAsync|PostAsync|GetAsync|HttpGet|HttpPost|MessagingService|MarketplaceService|TeleportService|SetAsync|UpdateAsync|IncrementAsync)\b|DataStore|Publish|Upload|SavePlace|CreatePlace|CreateAsset/i
const WEG = /\b(Destroy|ClearAllChildren|RemoveAsync|Debris)\b|[:.]\s*(Remove|Clear)\s*\(|\.Parent\s*=\s*nil\b/
const UNDURCHSICHTIG = /\b(loadstring|getfenv|setfenv|require)\b|\w+Async\b|\bgame\s*\[/
const DIENSTE = new Set('Workspace Lighting MaterialService ReplicatedFirst ReplicatedStorage ServerScriptService ServerStorage StarterGui StarterPack StarterPlayer SoundService Players Teams Selection ChangeHistoryService CollectionService RunService TweenService PhysicsService PathfindingService UserInputService TextService LogService'.split(' '))

const texte = (v: unknown): string[] => (typeof v === 'string' ? [v] : v && typeof v === 'object' ? Object.values(v).flatMap(texte) : [])

/** null = wirkt nur im offenen Place und löscht nichts. */
export function sonderLuau(input: unknown): Sonder | null {
  const code = texte(input).join('\n')
  if (!code.trim()) return 'unklar'
  if (RAUS.test(code)) return 'veroeffentlichen'
  // table.clear und table.remove ändern nur eine Liste im Skript, sie sind kleingeschrieben und zählen nicht.
  if (WEG.test(code)) return 'loeschen'
  if (UNDURCHSICHTIG.test(code)) return 'unklar'
  for (const m of code.matchAll(/\b(?:GetService|FindService|service)\b\s*\(?\s*(?:(["'])(\w+)\1)?/g)) if (!DIENSTE.has(m[2])) return 'unklar'
  for (const [name] of code.matchAll(/\b[A-Z]\w*Service\b/g)) if (name !== 'GetService' && name !== 'FindService' && !DIENSTE.has(name)) return 'unklar'
  return null
}
