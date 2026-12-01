// Prüflogik für den lokalen Release (Windows): sind Installer, latest.yml, Blockmap und das Update-Paket für den Knopf in der App
// (update.json, baxos-code.json.gz) da und passen sie zur Version?
// Reine Dateiprüfung, kein Netz, keine Zugangsdaten.
import { createHash } from 'node:crypto'
import { createReadStream, existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'

/** Namen, die electron-builder (NSIS) und pack-update.mjs für diese Version anlegen. */
export const erwarteteDateien = (version, produkt = 'BaxOS') => {
  const installer = `${produkt} Setup ${version}.exe`
  return { installer, blockmap: `${installer}.blockmap`, latest: 'latest.yml', manifest: 'update.json', paket: 'baxos-code.json.gz' }
}

/** Dateien, die ins GitHub-Release gehören. Der Update-Knopf der App liest nur update.json und baxos-code.json.gz. */
export const releaseDateien = (version, produkt = 'BaxOS') => {
  const s = erwarteteDateien(version, produkt)
  return [s.paket, s.manifest, s.installer]
}

/** Befehl zum Anlegen des Releases (läuft in cmd, PowerShell und bash). */
export const releaseBefehl = ({ version, commit, repo = 'Baxter17/baxos', produkt = 'BaxOS' }) => {
  const dateien = releaseDateien(version, produkt).map((d) => (d.includes(' ') ? `"dist/${d}"` : `dist/${d}`))
  const ziel = commit ? ` --target ${commit}` : ''
  return `gh release create v${version} ${dateien.join(' ')} --repo ${repo}${ziel} --title "${produkt} ${version}" --notes "Installer für Windows (.exe). In der App: Seitenleiste unten, Update laden."`
}

const wert = (s) => s.trim().replace(/^(['"])(.*)\1$/, '$2')

/** Liest die Felder, die für die Prüfung nötig sind, aus latest.yml (ohne YAML-Bibliothek). */
export const leseLatest = (text) => {
  const aus = { version: null, path: null, sha512: null, urls: [] }
  for (const zeile of text.split(/\r?\n/)) {
    let m = zeile.match(/^version:\s*(.+)$/)
    if (m) aus.version = wert(m[1])
    m = zeile.match(/^path:\s*(.+)$/)
    if (m) aus.path = wert(m[1])
    m = zeile.match(/^sha512:\s*(.+)$/)
    if (m) aus.sha512 = wert(m[1])
    m = zeile.match(/^\s*-\s*url:\s*(.+)$/)
    if (m) aus.urls.push(wert(m[1]))
  }
  return aus
}

const pruefsumme = (art, format) => (pfad) =>
  new Promise((ok, fehler) => {
    const h = createHash(art)
    createReadStream(pfad).on('data', (d) => h.update(d)).on('error', fehler).on('end', () => ok(h.digest(format)))
  })

/** SHA-512 (base64) einer Datei, gestreamt, damit auch große Installer nicht den Speicher füllen. */
export const sha512Von = pruefsumme('sha512', 'base64')
/** SHA-256 (hex) einer Datei, so wie pack-update.mjs sie in update.json schreibt. */
export const sha256Von = pruefsumme('sha256', 'hex')

/**
 * Prüft den Ausgabeordner. Liefert { ok, fehler, hinweise, dateien }.
 * `fehler` sind Gründe zum Abbrechen, `hinweise` nur Warnungen (etwa Reste älterer Versionen).
 */
export const pruefeRelease = async ({ ordner, version, produkt = 'BaxOS', hash = sha512Von, hash256 = sha256Von }) => {
  const fehler = []
  const hinweise = []
  const soll = erwarteteDateien(version, produkt)
  const dateien = []

  if (!existsSync(ordner)) return { ok: false, fehler: [`Ausgabeordner fehlt: ${ordner}`], hinweise, dateien }

  for (const [rolle, name] of Object.entries(soll)) {
    const pfad = join(ordner, name)
    if (!existsSync(pfad)) {
      fehler.push(`Fehlt (${rolle}): ${name}`)
      continue
    }
    const groesse = statSync(pfad).size
    dateien.push({ name, groesse })
    if (groesse === 0) fehler.push(`Leer (${rolle}): ${name}`)
  }

  if (existsSync(join(ordner, soll.latest))) {
    const latest = leseLatest(readFileSync(join(ordner, soll.latest), 'utf8'))
    if (latest.version !== version) fehler.push(`latest.yml nennt Version ${latest.version ?? '(keine)'}, package.json ${version}`)
    if (latest.path !== soll.installer) fehler.push(`latest.yml nennt Datei „${latest.path ?? '(keine)'}“, erwartet „${soll.installer}“`)
    if (!latest.urls.includes(soll.installer)) fehler.push(`latest.yml listet „${soll.installer}“ nicht unter files`)
    if (!latest.sha512) fehler.push('latest.yml enthält keine Prüfsumme (sha512)')
    else if (existsSync(join(ordner, soll.installer)) && statSync(join(ordner, soll.installer)).size > 0) {
      const echt = await hash(join(ordner, soll.installer))
      if (echt !== latest.sha512) fehler.push('Prüfsumme des Installers passt nicht zu latest.yml')
    }
  }

  const manifestPfad = join(ordner, soll.manifest)
  if (existsSync(manifestPfad)) {
    let m = null
    try {
      m = JSON.parse(readFileSync(manifestPfad, 'utf8'))
    } catch {
      fehler.push('update.json ist kein gültiges JSON')
    }
    if (m) {
      if (m.version !== version) fehler.push(`update.json nennt Version ${m.version ?? '(keine)'}, package.json ${version}`)
      const paketPfad = join(ordner, soll.paket)
      if (existsSync(paketPfad) && statSync(paketPfad).size > 0) {
        if (m.size !== statSync(paketPfad).size) fehler.push('Größe von baxos-code.json.gz passt nicht zu update.json')
        if (m.sha256 !== (await hash256(paketPfad))) fehler.push('Prüfsumme von baxos-code.json.gz passt nicht zu update.json')
      }
    }
  }

  const bekannt = new Set(Object.values(soll))
  for (const name of readdirSync(ordner)) {
    if (bekannt.has(name)) continue
    if (/Setup .*\.exe(\.blockmap)?$/.test(name)) hinweise.push(`Rest einer anderen Version: ${name}`)
  }

  return { ok: fehler.length === 0, fehler, hinweise, dateien }
}

export const groesseText = (bytes) => (bytes >= 1048576 ? `${(bytes / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`)
