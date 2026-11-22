// Einstieg von BaxOS. Setzt zuerst ein heruntergeladenes Update ein (oder nimmt ein fehlgeschlagenes zurück)
// und lädt erst danach das Programm. Diese Datei und updater/ ändern sich nur mit dem Installer.
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { applyPending } from './updater/swap.mjs'

const root = dirname(fileURLToPath(import.meta.url))
try {
  applyPending(root)
} catch (err) {
  // Ein Fehler beim Tauschen darf den Start nie verhindern: dann läuft die vorhandene Fassung.
  console.error('BaxOS: Update konnte nicht eingesetzt werden.', err)
}
await import(pathToFileURL(join(root, 'out/main/index.js')).href)
