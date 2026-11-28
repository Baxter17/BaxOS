import { join } from 'node:path'

/** Pfad zum BaxOS-Logo (PNG, 1024 px) für Fenster-Icon und Installer. */
export const logoPfad = (appPath: string): string => join(appPath, 'resources', 'logo', 'baxos-logo.png')
