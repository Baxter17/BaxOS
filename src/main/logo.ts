import { join } from 'node:path'

/** Kennung der App unter Windows, gleich der appId des Installers (package.json). */
export const APP_ID = 'de.baxos.app'

/** Pfad zum BaxOS-Logo (PNG, 1024 px). */
export const logoPfad = (appPath: string): string => join(appPath, 'resources', 'logo', 'baxos-logo.png')

/** Fenster-Icon: unter Windows die ICO-Datei mit allen Größen, sonst das PNG. */
export const fensterIcon = (appPath: string, platform: NodeJS.Platform): string =>
  platform === 'win32' ? join(appPath, 'resources', 'logo', 'baxos-logo.ico') : logoPfad(appPath)

/**
 * Angaben für die Windows-Taskleiste. Ein Update aus der App tauscht nur out/ und resources/, das Icon in der
 * .exe bleibt alt. Darum nennt das Fenster sein Icon selbst. Nur in der installierten App: im Probelauf
 * würde der Neustart-Befehl das nackte Electron starten.
 */
export function taskleiste(appPath: string, platform: NodeJS.Platform, packaged: boolean, exe: string): { appId: string; appIconPath: string; appIconIndex: number; relaunchCommand: string; relaunchDisplayName: string } | null {
  if (platform !== 'win32' || !packaged) return null
  return { appId: APP_ID, appIconPath: fensterIcon(appPath, platform), appIconIndex: 0, relaunchCommand: `"${exe}"`, relaunchDisplayName: 'BaxOS' }
}
