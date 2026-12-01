// Zeilenenden der Arbeitskopie auf LF bringen. Dateien, die vor der .gitattributes (eol=lf) mit CRLF ausgecheckt wurden,
// bleiben so liegen: git hält sie anhand von Dateizeit und Größe für unverändert und schreibt sie weder bei pull noch bei
// „reset --hard“ oder „checkout-index --force“ neu. Abhilfe pro Datei: aus dem Index nehmen und aus HEAD neu auschecken.
// Nur Dateien ohne lokale Änderung (laut git status), darum geht dabei nichts verloren.
// Von Hand: npm run zeilenenden
import { spawnSync } from 'node:child_process'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { packRoot } from './pack-root.mjs'

const PAKET = 100
const fehlerText = (r) => String(r?.stderr || r?.stdout || '').trim()
const stopp = (meldung) => ({ ok: false, meldung })

/** Git im Ordner `cwd` als Funktion (args) => { status, stdout, stderr }. */
export const gitIn = (cwd) => (args) => {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8' })
  return { status: r.status, stdout: r.stdout, stderr: r.error ? String(r.error.message) : r.stderr }
}

/**
 * @param {(args: string[]) => { status: number | null, stdout?: string, stderr?: string }} git
 * @param {(text: string) => void} [log]
 * @returns {{ ok: true, korrigiert: string[], uebersprungen: string[] } | { ok: false, meldung: string }}
 */
export const korrigiereZeilenenden = (git, log = () => {}) => {
  // Kein Git-Ordner (z. B. entpacktes ZIP): nichts zu korrigieren.
  const eol = git(['ls-files', '--eol', '-z'])
  if (eol.status !== 0) return { ok: true, korrigiert: [], uebersprungen: [] }

  // Im Index LF, in der Arbeitskopie CRLF, laut .gitattributes LF.
  const crlf = []
  for (const eintrag of String(eol.stdout ?? '').split('\0')) {
    const tab = eintrag.indexOf('\t')
    if (tab > 0 && /^i\/lf\s+w\/crlf\s+attr\/.*\beol=lf\b/.test(eintrag.slice(0, tab))) crlf.push(eintrag.slice(tab + 1))
  }
  if (crlf.length === 0) return { ok: true, korrigiert: [], uebersprungen: [] }

  const status = git(['status', '--porcelain', '-z'])
  if (status.status !== 0) return stopp(`git status ist fehlgeschlagen: ${fehlerText(status)}`)
  const geaendert = new Set()
  const teile = String(status.stdout ?? '').split('\0')
  for (let i = 0; i < teile.length; i++) {
    if (teile[i].length < 4) continue
    geaendert.add(teile[i].slice(3))
    if (/[RC]/.test(teile[i].slice(0, 2))) geaendert.add(teile[++i]) // Umbenennung: alter Pfad folgt
  }

  const uebersprungen = crlf.filter((p) => geaendert.has(p))
  const ziel = crlf.filter((p) => !geaendert.has(p))
  if (uebersprungen.length > 0) log(`${uebersprungen.length} Datei(en) mit CRLF haben lokale Änderungen und bleiben, wie sie sind: ${uebersprungen.slice(0, 5).join(', ')}`)
  if (ziel.length === 0) return { ok: true, korrigiert: [], uebersprungen }

  log(`${ziel.length} Datei(en) haben noch Windows-Zeilenenden (CRLF), schreibe sie mit LF neu`)
  for (let i = 0; i < ziel.length; i += PAKET) {
    const paket = ziel.slice(i, i + PAKET)
    const raus = git(['--literal-pathspecs', 'rm', '--cached', '-q', '--', ...paket])
    if (raus.status !== 0) return stopp(`Zeilenenden konnten nicht korrigiert werden: ${fehlerText(raus)}`)
    const rein = git(['--literal-pathspecs', 'checkout', 'HEAD', '--', ...paket])
    if (rein.status !== 0) {
      git(['--literal-pathspecs', 'reset', '-q', 'HEAD', '--', ...paket]) // Index wie vorher, die Dateien selbst liegen noch da
      return stopp(`Zeilenenden konnten nicht korrigiert werden: ${fehlerText(rein)}`)
    }
  }
  return { ok: true, korrigiert: ziel, uebersprungen }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const erg = korrigiereZeilenenden(gitIn(resolve(packRoot(import.meta.url))), (t) => console.log(t))
  if (!erg.ok) {
    console.error(`ABBRUCH: ${erg.meldung}`)
    process.exit(1)
  }
  if (erg.korrigiert.length === 0 && erg.uebersprungen.length === 0) console.log('Alle Dateien haben LF.')
  else if (erg.korrigiert.length > 0) console.log(`Fertig: ${erg.korrigiert.length} Datei(en) haben jetzt LF.`)
}
