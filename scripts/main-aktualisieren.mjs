// Logik für „main von GitHub holen“: prüft die Arbeitskopie, wechselt auf main und zieht origin/main nur per Fast-Forward.
// Reine Logik: `git` ist eine Funktion (args) => { status, stdout, stderr }, damit sie ohne echtes Repo testbar ist.
// Verwirft nie lokale Änderungen und pusht nie: kein reset, kein stash, kein push, kein --force. Einzige Ausnahme bei sauberem Baum: CRLF-Dateien per checkout-index auf LF neu schreiben.

const aus = (r) => String(r?.stdout ?? '').trim()
const fehlerText = (r) => String(r?.stderr ?? r?.stdout ?? '').trim()

const stopp = (meldung) => ({ ok: false, meldung })

/**
 * @param {(args: string[]) => { status: number | null, stdout?: string, stderr?: string }} git
 * @param {(text: string) => void} [log]
 * @returns {{ ok: true, commit: string, kurz: string, vorher: string, zuvor: string, neu: boolean, zeilenendenKorrigiert: number } | { ok: false, meldung: string }}
 */
export const aktualisiereMain = (git, log = () => {}) => {
  const inRepo = git(['rev-parse', '--is-inside-work-tree'])
  if (inRepo.status !== 0 || aus(inRepo) !== 'true') return stopp('Das ist kein Git-Ordner. Das Skript im BaxOS-Projektordner ausführen.')

  // 1. Sauberkeit: nichts Uncommittetes (auch keine neuen Dateien), sonst könnte der Wechsel etwas überschreiben.
  const status = git(['status', '--porcelain'])
  if (status.status !== 0) return stopp(`git status ist fehlgeschlagen: ${fehlerText(status)}`)
  if (aus(status) !== '') {
    const zeilen = aus(status).split(/\r?\n/)
    const liste = zeilen.slice(0, 10).join('\n  ')
    const mehr = zeilen.length > 10 ? `\n  … und ${zeilen.length - 10} weitere` : ''
    return stopp(`Es gibt nicht committete Änderungen. Nichts wurde verändert. Erst committen oder sichern:\n  ${liste}${mehr}`)
  }

  // 2. Auf main wechseln (ohne Zwang).
  const branch = git(['symbolic-ref', '--short', '-q', 'HEAD'])
  const zuvor = aus(branch)
  if (branch.status !== 0 || zuvor === '') return stopp('Der Ordner steht auf keinem Branch (losgelöster HEAD). Nichts wurde verändert. Erst „git switch main“ von Hand ausführen.')
  if (zuvor !== 'main') {
    log(`Wechsle von „${zuvor}“ auf main`)
    const wechsel = git(['switch', 'main'])
    if (wechsel.status !== 0) return stopp(`Wechsel auf main nicht möglich (liegt main in einem anderen Ordner offen?): ${fehlerText(wechsel)}`)
  }

  // 3. Stand von GitHub holen (nur lesen).
  log('Hole origin/main von GitHub')
  const holen = git(['fetch', 'origin', 'main'])
  if (holen.status !== 0) return stopp(`git fetch ist fehlgeschlagen (Netz oder GitHub-Anmeldung?): ${fehlerText(holen)}`)

  const vorher = aus(git(['rev-parse', 'HEAD']))
  const remote = git(['rev-parse', '--verify', 'origin/main'])
  if (remote.status !== 0) return stopp('origin/main wurde nicht gefunden.')

  // 4. Nur Fast-Forward: lokales main muss in origin/main enthalten sein.
  const vorn = git(['merge-base', '--is-ancestor', 'HEAD', 'origin/main'])
  if (vorn.status === 1) {
    return stopp('Dein lokales main hat Commits, die nicht auf GitHub sind (oder main ist auseinandergelaufen). Fast-Forward ist nicht möglich. Nichts wurde verändert. Klär das von Hand, das Skript verwirft nichts.')
  }
  if (vorn.status !== 0) return stopp(`Vergleich mit origin/main ist fehlgeschlagen: ${fehlerText(vorn)}`)

  const merge = git(['merge', '--ff-only', 'origin/main'])
  if (merge.status !== 0) return stopp(`Fast-Forward ist fehlgeschlagen: ${fehlerText(merge)}`)

  // 5. Zeilenenden: Dateien, die vor der .gitattributes mit CRLF ausgecheckt wurden, bleiben bei „schon aktuell“ unverändert
  // liegen (git fasst unveränderte Dateien nicht an) und lassen den Zeilenenden-Test scheitern. Der Baum ist hier sauber,
  // darum schreibt checkout-index nur diese Dateien nach der .gitattributes (LF) neu. Kein reset, nichts geht verloren.
  const eol = git(['ls-files', '--eol'])
  const crlf = eol.status === 0 ? aus(eol).split('\n').filter((z) => /^i\/\S+\s+w\/crlf\s+attr\/[^\t]*eol=lf/.test(z)).length : 0
  if (crlf > 0) {
    log(`${crlf} Datei(en) haben noch Windows-Zeilenenden (CRLF), schreibe sie mit LF neu`)
    const neu = git(['checkout-index', '--force', '--all'])
    if (neu.status !== 0) return stopp(`Zeilenenden konnten nicht korrigiert werden: ${fehlerText(neu)}`)
  }

  const commit = aus(git(['rev-parse', 'HEAD']))
  const kurz = aus(git(['rev-parse', '--short', 'HEAD'])) || commit.slice(0, 7)
  return { ok: true, commit, kurz, vorher, zuvor, neu: commit !== vorher, zeilenendenKorrigiert: crlf }
}
