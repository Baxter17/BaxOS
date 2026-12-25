import { createHash, randomBytes } from 'node:crypto'
import { chmodSync, copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { AnsichtZustand } from '../shared/robloxAnsicht'
import type { Exec } from './projectChecks'
import { extractZip, listZip, zipFiles } from './skillImport'
import { isObject, readJson, writeJson } from './store'

/*
 * ROBLOX-ANSICHT: „In Studio öffnen“ für Thomas. BaxOS holt den aktuellen Stand von main, baut daraus den Place und
 * öffnet ihn in Roblox Studio. Im Repo liegt nur der Quelltext, darum braucht es rojo (Quelltext zu Place) und lune
 * (setzt das fertige Hotel hinein, werkzeuge/bauen.luau). Beide lädt BaxOS einmal, feste Fassung mit fester Prüfsumme.
 *
 * Der Projektordner und die Arbeitskopien des Teams bleiben unberührt: gebaut wird aus einem Archiv des Commits. Gebaut
 * wird nur main, nie ein offener Pull Request: die Bauskripte laufen auf dem Rechner von Thomas, main hat er freigegeben.
 */

export interface Werkzeug {
  name: 'rojo' | 'lune'
  version: string
  url: (paket: string) => string
  /** SHA-256 der Pakete, am 2026-12-25 aus den offiziellen Releases berechnet. */
  sha256: Record<string, string>
}

/** Fassungen wie in der CLAUDE.md des Spiels. Neue Fassung: Version und alle Prüfsummen zusammen ändern. */
export const WERKZEUGE: Record<'rojo' | 'lune', Werkzeug> = {
  rojo: {
    name: 'rojo',
    version: '7.8.1',
    url: (p) => `https://github.com/rojo-rbx/rojo/releases/download/v7.8.1/rojo-7.8.1-${p}.zip`,
    sha256: {
      'windows-x86_64': '24e97b03021afe7a24f32823098bb32b050f79b861d2eeb7247c1e491f146ee4',
      'windows-aarch64': 'fcc2e79f135b2e959dac39658195956c23c15e21e8b9d2ef22fdacf50248d76e',
      'macos-x86_64': 'e367ce108144d92ecf6bc00e7194c23bf80066aa0728126984b06160ac75cdcc',
      'macos-aarch64': 'e593e4745960116d0d869ffd2362d7bda5c2d6ff89ad890867da0f409eac922b',
      'linux-x86_64': '4d451aa970f3c5f2bd28382fab7998c4e4e15c2090ba5dbd59b807d6eeacd863'
    }
  },
  lune: {
    name: 'lune',
    version: '0.11.2',
    url: (p) => `https://github.com/lune-org/lune/releases/download/v0.11.2/lune-0.11.2-${p}.zip`,
    sha256: {
      'windows-x86_64': '6d57c0becb358e5865abc60a5b8c442f4a48e3882439c6e7c39f24216b623790',
      'windows-aarch64': 'bf152ed4070405864abc5a92f36655ef6a2d4d92e36f32151869ec55fdb4553e',
      'macos-x86_64': '6cc504d9910ec77f0c5b06bfe3d0a3bbf0d68220115eb8a84418ec0d0f71988a',
      'macos-aarch64': '36f4fddf552d1f18d33dfde431085a57a849f4f76b400dcaeca4d81a95557593',
      'linux-x86_64': '319d7ffaca3a0c18ce3bea918f05a9c4d92baec66b9dde4b497d528bdead6b7e'
    }
  }
}

/** Name des Pakets für diesen Rechner, z. B. windows-x86_64. */
export function paketName(platform: NodeJS.Platform, arch: string): string {
  const os = platform === 'win32' ? 'windows' : platform === 'darwin' ? 'macos' : platform
  return `${os}-${arch === 'x64' ? 'x86_64' : arch === 'arm64' ? 'aarch64' : arch}`
}

/** So viele geöffnete Stände bleiben liegen, ältere räumt BaxOS weg (nie einen, den Thomas in Studio gespeichert hat). */
export const STAENDE_BEHALTEN = 5
/** Steht im Dateinamen, damit das Roblox-Team die Fenster von Thomas in Studio erkennt (robloxTeam.ts). */
export const ANSICHT_MARKE = 'Ansicht'
const BAU_MS = 5 * 60_000
const LADEN_MS = 5 * 60_000

interface Stand {
  datei: string
  sha: string
  /** Prüfsumme der gebauten Datei: weicht sie ab, hat Thomas in Studio hineingespeichert. */
  sha256: string
}

export interface AnsichtDeps {
  /** Ordner für Werkzeuge und gebaute Stände, z. B. ~/BaxOS/roblox. */
  dir: string
  platform: NodeJS.Platform
  arch: string
  fetch: (url: string, init?: RequestInit) => Promise<Response>
  /** Klon des Spiels, bei Bedarf frisch geholt. Text = Grund, warum es nicht geht. */
  projekt: () => Promise<{ path: string; name: string; branch: string } | string>
  /** Holt den Branch von GitHub und nennt seinen letzten Commit. */
  holen: (path: string, branch: string) => Promise<{ sha: string; titel: string; at: string }>
  /** Schreibt den Quelltext eines Commits als ZIP nach ziel. */
  archiv: (path: string, sha: string, ziel: string) => Promise<void>
  exec: Exec
  /** Umgebung für die Bauprogramme, ohne Geheimnisse. */
  env: () => Record<string, string>
  /** Datei mit dem Standardprogramm öffnen. Fehlertext oder ''. */
  oeffnen: (datei: string) => Promise<string>
  geaendert: (z: AnsichtZustand) => void
}

const sha256 = (b: Buffer): string => createHash('sha256').update(b).digest('hex')
const letzteZeilen = (out: string): string => out.replace(/\u001b\[[0-9;]*m/g, '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean).slice(-3).join(' ').slice(0, 300)
const text = (err: unknown): string => (err instanceof Error ? err.message : String(err))

export class RobloxAnsicht {
  private z: AnsichtZustand = {}
  private lauf: Promise<AnsichtZustand> | null = null

  constructor(private readonly d: AnsichtDeps) {}

  zustand(): AnsichtZustand {
    return this.z
  }

  /** Holen, bauen, öffnen. Ein zweiter Klick währenddessen hängt sich an den laufenden Vorgang. */
  oeffnen(): Promise<AnsichtZustand> {
    this.lauf ??= this.los()
      .then(
        (offen) => this.setze({ offen }),
        (err) => this.setze({ fehler: text(err) })
      )
      .finally(() => (this.lauf = null))
    return this.lauf
  }

  /** Hinweis zum letzten Lauf schließen. Ein laufender Vorgang bleibt sichtbar. */
  schliessen(): void {
    if (!this.lauf) this.setze({})
  }

  private setze(z: AnsichtZustand): AnsichtZustand {
    this.z = z
    this.d.geaendert(z)
    return z
  }

  private async los(): Promise<NonNullable<AnsichtZustand['offen']>> {
    this.setze({ schritt: 'Holt den Stand von GitHub' })
    const p = await this.d.projekt()
    if (typeof p === 'string') throw new Error(p)
    const c = await this.d.holen(p.path, p.branch)
    const da = this.staende().find((s) => s.sha === c.sha && this.unveraendert(s))
    let datei = da ? join(this.ordner(), da.datei) : ''
    let hinweis = ''
    if (!datei) ({ datei, hinweis } = await this.bauen(p, c.sha))
    this.setze({ schritt: 'Öffnet Roblox Studio' })
    const err = await this.d.oeffnen(datei)
    if (err) throw new Error(`Der Place ist gebaut, aber Roblox Studio ging nicht auf. Ist Studio installiert? Die Datei liegt hier: ${datei}`)
    return { branch: p.branch, sha: c.sha, titel: c.titel, at: c.at, ...(hinweis ? { hinweis } : {}) }
  }

  // ── Bauen ─────────────────────────────────────────────────────────────────

  private async bauen(p: { path: string; name: string; branch: string }, sha: string): Promise<{ datei: string; hinweis: string }> {
    const rojo = await this.werkzeug(WERKZEUGE.rojo)
    const lune = await this.werkzeug(WERKZEUGE.lune)
    this.setze({ schritt: 'Baut den Place' })
    this.resteWeg()
    const bau = join(this.d.dir, `bau-${randomBytes(4).toString('hex')}`)
    const quelle = join(bau, 'quelle')
    mkdirSync(quelle, { recursive: true })
    try {
      const zip = join(bau, 'quelle.zip')
      await this.d.archiv(p.path, sha, zip)
      for (const f of zipFiles(readFileSync(zip)).files) {
        const ziel = join(quelle, ...f.path.split('/'))
        mkdirSync(dirname(ziel), { recursive: true })
        writeFileSync(ziel, f.read())
      }
      const roh = join(bau, 'roh.rbxl')
      const r = await this.start(rojo, ['build', 'default.project.json', '-o', roh], quelle)
      if (!r.ok || !existsSync(roh)) throw new Error(`Der Stand von ${p.branch} lässt sich nicht bauen: ${r.meldung || 'rojo hat keine Datei geschrieben.'}`)
      // Zweiter Schritt des Spiels: das fertige Hotel hineinsetzen. Klappt er nicht, baut das Spiel es beim Start selbst.
      let fertig = roh
      let hinweis = ''
      if (existsSync(join(quelle, 'werkzeuge', 'bauen.luau'))) {
        const l = await this.start(lune, ['run', 'werkzeuge/bauen', roh, join(bau, 'fertig')], quelle)
        if (l.ok && existsSync(join(bau, 'fertig.rbxl'))) fertig = join(bau, 'fertig.rbxl')
        else hinweis = `Das Hotel siehst du erst nach Play, das Einbauen ging nicht: ${l.meldung || 'lune hat keine Datei geschrieben.'}`
      }
      const datei = this.ablegen(fertig, `${p.name} ${ANSICHT_MARKE} ${p.branch.replace(/[^A-Za-z0-9._-]/g, '-')} ${sha.slice(0, 7)}`, sha, !hinweis)
      return { datei, hinweis }
    } finally {
      weg(bau)
    }
  }

  private async start(file: string, args: string[], cwd: string): Promise<{ ok: boolean; meldung: string }> {
    const r = await this.d.exec({ file, args, shell: false }, { cwd, env: this.d.env(), timeoutMs: BAU_MS })
    return { ok: r.code === 0 && !r.timedOut, meldung: r.timedOut ? 'Es hat zu lange gedauert.' : letzteZeilen(r.out) }
  }

  // ── Werkzeuge ─────────────────────────────────────────────────────────────

  /** Pfad des Programms. Fehlt es, einmal laden, Prüfsumme vergleichen, auspacken. */
  private async werkzeug(w: Werkzeug): Promise<string> {
    const exe = this.d.platform === 'win32' ? `${w.name}.exe` : w.name
    const ziel = join(this.d.dir, 'werkzeuge', `${w.name}-${w.version}`, exe)
    if (existsSync(ziel)) return ziel
    const paket = paketName(this.d.platform, this.d.arch)
    const soll = w.sha256[paket]
    if (!soll) throw new Error(`Für diesen Rechner (${paket}) gibt es kein ${w.name}.`)
    this.setze({ schritt: `Lädt ${w.name} (nur beim ersten Mal)` })
    let buf: Buffer
    try {
      const res = await this.d.fetch(w.url(paket), { signal: AbortSignal.timeout(LADEN_MS) })
      if (!res.ok) throw new Error(`GitHub meldet Fehler ${res.status}`)
      buf = Buffer.from(await res.arrayBuffer())
    } catch (err) {
      throw new Error(`${w.name} ließ sich nicht laden (${text(err).slice(0, 160)}). Prüf die Internetverbindung und versuch es noch einmal.`)
    }
    if (sha256(buf) !== soll) throw new Error(`Die Prüfsumme von ${w.name} stimmt nicht. BaxOS startet die Datei nicht. Versuch es noch einmal.`)
    const e = listZip(buf).find((x) => x.name === exe && !x.dir && !x.link)
    if (!e) throw new Error(`Im Paket von ${w.name} fehlt das Programm.`)
    mkdirSync(dirname(ziel), { recursive: true })
    // Erst daneben schreiben, dann umbenennen: ein Abbruch hinterlässt nie ein halbes Programm.
    const neu = `${ziel}.neu`
    writeFileSync(neu, extractZip(buf, e))
    if (this.d.platform !== 'win32') chmodSync(neu, 0o755)
    renameSync(neu, ziel)
    return ziel
  }

  // ── Gebaute Stände ────────────────────────────────────────────────────────

  private ordner(): string {
    return join(this.d.dir, 'staende')
  }

  private staende(): Stand[] {
    const l = readJson<{ staende?: unknown }>(join(this.d.dir, 'staende.json'), {}, { valid: (v): v is { staende?: unknown } => isObject(v) }).staende
    return Array.isArray(l) ? l.filter((s): s is Stand => isObject(s) && typeof s.sha === 'string' && typeof s.sha256 === 'string' && typeof s.datei === 'string' && /^[^\\/]+\.rbxl$/.test(s.datei)) : []
  }

  /** Liegt die Datei noch genau so da, wie BaxOS sie gebaut hat? */
  private unveraendert(s: Stand): boolean {
    try {
      return sha256(readFileSync(join(this.ordner(), s.datei))) === s.sha256
    } catch {
      return false
    }
  }

  /**
   * Legt den gebauten Place unter einem freien Namen ab, überschreibt also nie, was Thomas in Studio gespeichert hat.
   * merken = beim nächsten Klick auf denselben Stand wiederverwenden.
   */
  private ablegen(von: string, name: string, sha: string, merken: boolean): string {
    mkdirSync(this.ordner(), { recursive: true })
    let datei = `${name}.rbxl`
    for (let i = 2; existsSync(join(this.ordner(), datei)); i++) datei = `${name} (${i}).rbxl`
    const ziel = join(this.ordner(), datei)
    copyFileSync(von, ziel)
    const neu: Stand = { datei, sha: merken ? sha : '', sha256: sha256(readFileSync(ziel)) }
    writeJson(join(this.d.dir, 'staende.json'), { staende: this.aufraeumen([neu, ...this.staende()]) })
    return ziel
  }

  /** Ältere Stände löschen. Von Thomas gespeicherte und in Studio offene (.lock daneben) bleiben liegen. */
  private aufraeumen(alle: Stand[]): Stand[] {
    return alle.filter((s, i) => {
      const f = join(this.ordner(), s.datei)
      if (!existsSync(f)) return false
      if (i < STAENDE_BEHALTEN || existsSync(`${f}.lock`) || !this.unveraendert(s)) return true
      weg(f)
      return existsSync(f)
    })
  }

  /** Bauordner abgebrochener Läufe (Absturz, Neustart) wegräumen. */
  private resteWeg(): void {
    try {
      for (const f of readdirSync(this.d.dir)) if (/^bau-[0-9a-f]{8}$/.test(f) && statSync(join(this.d.dir, f)).isDirectory()) weg(join(this.d.dir, f))
    } catch {
      // Ordner fehlt noch
    }
  }
}

/** Löschen, das nichts aufhält: Virenscanner oder Studio halten unter Windows Dateien manchmal noch fest. */
function weg(pfad: string): void {
  try {
    rmSync(pfad, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 })
  } catch {
    // bleibt liegen, der nächste Lauf räumt auf
  }
}
