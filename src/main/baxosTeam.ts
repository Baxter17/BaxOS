import { createHash } from 'node:crypto'
import { copyFileSync, existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { slugify, type Project, type TeamId } from '../shared/types'

/*
 * Das Team „BaxOS“ entwickelt BaxOS selbst weiter. Es arbeitet über die vorhandene Projekt-Anbindung
 * im Repo Baxter17/baxos: eigener Klon, eigene Arbeitskopie je Aufgabe, Push und Pull Request nur
 * durch einen Klick von Thomas. Thomas baut nichts lokal: fertig ist eine Änderung erst als Pull
 * Request, den Installer baut GitHub Actions nach dem Zusammenführen.
 */

export const BAXOS_REPO = 'Baxter17/baxos'
export const BAXOS_TEAM = 'baxos' as const

/** Satz am Ende jeder Aufgabe des Teams. */
export const BAXOS_DONE_NOTE = 'Fertig ist die Änderung erst, wenn sie als Pull Request auf GitHub liegt. Erstelle ihn im Master unter „Ergebnis prüfen“. Nach dem Zusammenführen baut GitHub Actions den neuen Installer, den lädst du dort herunter.'

/** Zusatzregel für den Plan des Teams (fest je Team, der Prompt-Cache bleibt erhalten). */
export const BAXOS_PLAN_RULE = '- Dieses Team ändert BaxOS selbst. Plane kleine Schritte. Ein Kriterium ist immer: typecheck, Tests und Build laufen fehlerfrei, neue Logik hat Tests. Berührt die Aufgabe Rechte, Geheimnisse oder Freigaben, stell zuerst eine rueckfrage.'

/** Zusatzregeln für den Ausführer des Teams (fest je Team, der Prompt-Cache bleibt erhalten). */
export const BAXOS_EXECUTOR_RULES = [
  '- Du änderst BaxOS selbst (Electron, React, TypeScript). Lies zuerst die Skills „BaxOS-Architektur“ und „BaxOS-Regeln“.',
  '- Halte Änderungen klein und ergänze immer Tests. Lass vor dem Fertigmelden npm run typecheck, npm test und npm run build laufen.',
  '- Rechte-Regeln in src/main/policy.ts lockerst du nie. Keine neuen Abhängigkeiten in package.json ohne Rückfrage. Erhöhe die Version in package.json.',
  '- Willst du Rechte, Geheimnisse oder Freigaben ändern, rufe vorher ask_approval mit dem genauen Vorhaben auf und warte die Antwort ab.',
  '- Oberfläche auf Deutsch in Du-Form, Gestaltung nach docs/DESIGN.md. Thomas baut nichts lokal: fertig ist die Änderung erst als Pull Request.'
].join('\n')

/** Projekt des BaxOS-Teams, falls verbunden und dem Team zugeordnet. */
export function baxosProject(projects: Project[]): Project | null {
  return projects.find((p) => p.teams.includes(BAXOS_TEAM)) ?? null
}

/** Ist das Projekt der BaxOS-Klon? Groß- und Kleinschreibung spielt bei GitHub keine Rolle. */
export const isBaxosRepo = (repo?: string): boolean => !!repo && repo.toLowerCase() === BAXOS_REPO.toLowerCase()

/**
 * Sorgt dafür, dass das BaxOS-Team sein Projekt hat. Gibt '' zurück, wenn alles bereit ist,
 * sonst einen Satz, was fehlt. Ein vorhandener Klon von Baxter17/baxos wird dem Team zugeordnet,
 * fehlt er, klont BaxOS ihn (mit Token, falls vorhanden; öffentliche Repos gehen auch ohne).
 */
export async function ensureBaxosProject(
  d: {
    projects(): Project[]
    save(projects: Project[]): void
    exists(path: string): boolean
    clone(repo: string): Promise<Project>
    hasToken: boolean
  },
  // Auch für andere Teams mit festem Repo (Roblox, robloxTeam.ts).
  ziel: { team: TeamId; repo: string; name: string } = { team: BAXOS_TEAM, repo: BAXOS_REPO, name: 'BaxOS' }
): Promise<string> {
  const list = d.projects()
  const own = list.find((p) => p.teams.includes(ziel.team))
  if (own) return d.exists(own.path) ? '' : `Der Ordner des ${ziel.name}-Projekts fehlt (${own.path}). Verbinde ${ziel.repo} unter Verbindungen neu.`
  const clone = list.find((p) => !!p.repo && p.repo.toLowerCase() === ziel.repo.toLowerCase())
  if (clone && d.exists(clone.path)) {
    d.save(list.map((p) => (p.id === clone.id ? { ...p, teams: [...new Set([...p.teams, ziel.team])] } : p)))
    return ''
  }
  try {
    const p = await d.clone(ziel.repo)
    d.save([...d.projects(), { ...p, teams: [ziel.team] }])
    return ''
  } catch {
    return d.hasToken
      ? `Das Repo ${ziel.repo} ließ sich nicht klonen. Prüf unter Verbindungen, ob dein GitHub-Token Zugriff darauf hat.`
      : `Für das ${ziel.name}-Team fehlt die GitHub-Verbindung: trag unter Verbindungen dein GitHub-Token ein, dann klont BaxOS ${ziel.repo} von selbst.`
  }
}

export interface SeedSkill {
  slug: string
  name: string
  description: string
  body: string
}

/** Liest die mitgelieferten Skills aus resources/baxos-team (Markdown mit name und description im Kopf). */
export function readSeedSkills(dir: string, only?: string): SeedSkill[] {
  if (!existsSync(dir)) return []
  const out: SeedSkill[] = []
  for (const f of readdirSync(dir).filter((x) => (only ? x === only : x.endsWith('.md'))).sort()) {
    const text = readFileSync(join(dir, f), 'utf8')
    const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(text)
    const meta: Record<string, string> = {}
    for (const line of (m?.[1] ?? '').split(/\r?\n/)) {
      const i = line.indexOf(':')
      if (i > 0) meta[line.slice(0, i).trim()] = line.slice(i + 1).trim()
    }
    const body = (m ? text.slice(m[0].length) : text).trim()
    if (!meta.name || !body) continue
    out.push({ slug: slugify(meta.name), name: meta.name, description: meta.description ?? '', body })
  }
  return out
}

/**
 * Kopiert die mitgelieferten Skills in die Skills des Teams. Vorhandene Skills (auch vom Team
 * verbesserte) werden nie überschrieben. Gibt die Namen der neu angelegten zurück.
 */
export function seedBaxosSkills(dir: string, has: (slug: string) => boolean, create: (s: SeedSkill) => void): string[] {
  const added: string[] = []
  for (const s of readSeedSkills(dir)) {
    if (has(s.slug)) continue
    create(s)
    added.push(s.name)
  }
  return added
}

/**
 * Mitgelieferte Skills als Ordner (je Ordner eine SKILL.md plus Daten wie hooks.json). Legt fehlende Skills an
 * und kopiert die Daten dazu. Vorhandene Skills bleiben unberührt; fehlende Datendateien werden ergänzt.
 */
export function seedSkillFolders(dir: string, d: { has: (slug: string) => boolean; create: (s: SeedSkill) => void; folder: (slug: string) => string }): string[] {
  if (!existsSync(dir)) return []
  const added: string[] = []
  for (const name of readdirSync(dir).sort()) {
    const sub = join(dir, name)
    if (!existsSync(join(sub, 'SKILL.md'))) continue
    const s = readSeedSkills(sub, 'SKILL.md')[0]
    if (!s) continue
    if (!d.has(s.slug)) {
      d.create(s)
      if (!d.has(s.slug)) continue
      added.push(s.name)
    }
    const target = d.folder(s.slug)
    for (const f of readdirSync(sub)) {
      if (f === 'SKILL.md' || !statSync(join(sub, f)).isFile()) continue
      const to = join(target, f)
      if (!existsSync(to)) copyFileSync(join(sub, f), to)
    }
  }
  return added
}

const hash = (t: string): string => createHash('sha256').update(t).digest('hex')

/**
 * Hebt einen mitgelieferten Skill-Ordner auf die neue Fassung, ohne Änderungen von Thomas oder dem Team zu
 * überschreiben: die Anleitung nur, wenn sie genau einer bekannten alten Fassung entspricht, Datendateien nur,
 * wenn sie fehlen oder eine bekannte alte Fassung sind. Gibt zurück, was ersetzt wurde.
 */
export function upgradeSeedFolder(
  sub: string,
  d: { body: () => string; install: (s: SeedSkill) => void; folder: string },
  alt: { skill: string[]; dateien: Record<string, string[]> }
): string[] {
  const neu = readSeedSkills(sub, 'SKILL.md')[0]
  if (!neu || !existsSync(d.folder)) return []
  const out: string[] = []
  const jetzt = d.body().replace(/\r\n/g, '\n').trim()
  const aktuell = jetzt === neu.body.replace(/\r\n/g, '\n').trim()
  if (!aktuell && alt.skill.includes(hash(jetzt))) {
    d.install(neu)
    out.push('SKILL.md')
  } else if (!aktuell) {
    // Vom Team geänderte Anleitung: die Datendateien bleiben auch, sonst passt beides nicht zusammen.
    return out
  }
  for (const f of readdirSync(sub)) {
    if (f === 'SKILL.md' || !statSync(join(sub, f)).isFile()) continue
    const ziel = join(d.folder, f)
    const quelle = readFileSync(join(sub, f))
    if (existsSync(ziel)) {
      const vorhanden = readFileSync(ziel)
      if (vorhanden.equals(quelle) || !(alt.dateien[f] ?? []).includes(hash(vorhanden.toString('utf8').replace(/\r\n/g, '\n')))) continue
    }
    copyFileSync(join(sub, f), ziel)
    out.push(f)
  }
  return out
}
