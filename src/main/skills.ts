import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync, appendFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import type { SkillInfo, TeamId } from '../shared/types'

export const slugify = (s: string): string =>
  s
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48) || 'skill'

const cmp = (a: string, b: string): number => {
  const x = a.split('.').map(Number)
  const y = b.split('.').map(Number)
  return x[0] - y[0] || x[1] - y[1] || x[2] - y[2]
}
const one = (s: string): string => s.replace(/\s+/g, ' ').trim()

/**
 * Skills der Teams: skills/<team>/<name>/SKILL.md im Vault, dazu jede Version als eigene Datei
 * und ein CHANGELOG. Eine Version wird nie überschrieben, Zurückholen erzeugt eine neue Version.
 */
export class Skills {
  private readonly root: string

  constructor(vaultDir: string) {
    this.root = join(vaultDir, 'skills')
  }

  private dir(team: string, slug: string): string {
    return join(this.root, team, slug)
  }

  private parse(team: TeamId, slug: string): { info: SkillInfo; body: string } | null {
    const file = join(this.dir(team, slug), 'SKILL.md')
    if (!existsSync(file)) return null
    const text = readFileSync(file, 'utf8')
    const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(text)
    const meta: Record<string, string> = {}
    for (const line of (m?.[1] ?? '').split(/\r?\n/)) {
      const i = line.indexOf(':')
      if (i > 0) meta[line.slice(0, i).trim()] = line.slice(i + 1).trim()
    }
    const vdir = join(this.dir(team, slug), 'versions')
    const versions = existsSync(vdir) ? readdirSync(vdir).filter((f) => /^\d+\.\d+\.\d+\.md$/.test(f)).map((f) => f.slice(0, -3)).sort(cmp) : []
    return { info: { team, name: meta.name || slug, slug, description: meta.description || '', version: meta.version || '1.0.0', updated: meta.updated || '', versions, derivedFrom: meta.derived_from || undefined }, body: m ? text.slice(m[0].length).trim() : text.trim() }
  }

  private write(info: Omit<SkillInfo, 'versions'>, body: string, change: string): SkillInfo {
    const dir = this.dir(info.team, info.slug)
    mkdirSync(join(dir, 'versions'), { recursive: true })
    const head = ['---', `name: ${one(info.name)}`, `description: ${one(info.description)}`, `version: ${info.version}`, `team: ${info.team}`, `updated: ${info.updated}`, info.derivedFrom ? `derived_from: ${info.derivedFrom}` : '', '---'].filter(Boolean).join('\n')
    writeFileSync(join(dir, 'SKILL.md'), `${head}\n\n${body.trim()}\n`, 'utf8')
    writeFileSync(join(dir, 'versions', `${info.version}.md`), `${body.trim()}\n`, 'utf8')
    appendFileSync(join(dir, 'CHANGELOG.md'), `- ${info.version} (${info.updated}): ${one(change)}\n`, 'utf8')
    return this.parse(info.team, info.slug)!.info
  }

  list(team?: TeamId): SkillInfo[] {
    if (!existsSync(this.root)) return []
    const out: SkillInfo[] = []
    for (const t of readdirSync(this.root)) {
      if ((team && t !== team) || !statSync(join(this.root, t)).isDirectory()) continue
      for (const slug of readdirSync(join(this.root, t))) {
        const s = this.parse(t as TeamId, slug)
        if (s) out.push(s.info)
      }
    }
    return out.sort((a, b) => a.team.localeCompare(b.team) || a.name.localeCompare(b.name, 'de'))
  }

  /** Inhalt eines Skills, wahlweise einer älteren Version. */
  body(team: TeamId, slug: string, version?: string): string {
    if (version && /^\d+\.\d+\.\d+$/.test(version)) {
      const f = join(this.dir(team, slug), 'versions', `${version}.md`)
      if (existsSync(f)) return readFileSync(f, 'utf8').trim()
    }
    return this.parse(team, slug)?.body ?? ''
  }

  /** Neuer Skill in Version 1.0.0. Gibt es den Namen im Team schon, wird er stattdessen verbessert. */
  create(team: TeamId, name: string, description: string, body: string, opts: { derivedFrom?: string; today?: string } = {}): SkillInfo | null {
    if (!one(name) || !body.trim()) return null
    const slug = slugify(name)
    if (this.parse(team, slug)) return this.improve(team, slug, body, 'Inhalt aus neuer Aufgabe übernommen', opts.today)
    return this.write({ team, name: one(name).slice(0, 60), slug, description: one(description).slice(0, 200), version: '1.0.0', updated: opts.today ?? new Date().toISOString().slice(0, 10), derivedFrom: opts.derivedFrom }, body, opts.derivedFrom ? `übernommen von ${opts.derivedFrom}` : 'erstellt')
  }

  /** Neue Unterversion mit geändertem Inhalt. Unveränderter Inhalt erzeugt keine Version. */
  improve(team: TeamId, slug: string, body: string, reason: string, today?: string): SkillInfo | null {
    const cur = this.parse(team, slug)
    if (!cur || !body.trim()) return null
    if (cur.body === body.trim()) return cur.info
    const [maj, min] = cur.info.version.split('.').map(Number)
    return this.write({ ...cur.info, version: `${maj}.${min + 1}.0`, updated: today ?? new Date().toISOString().slice(0, 10) }, body, reason || 'verbessert')
  }

  /** Holt eine frühere Version zurück, als neue Version obenauf. */
  rollback(team: TeamId, slug: string, version: string): SkillInfo | null {
    const cur = this.parse(team, slug)
    if (!cur || !cur.info.versions.includes(version) || version === cur.info.version) return null
    return this.improve(team, slug, this.body(team, slug, version), `zurückgeholt von Version ${version}`)
  }

  copyTo(fromTeam: TeamId, slug: string, toTeam: TeamId): SkillInfo | null {
    const src = this.parse(fromTeam, slug)
    if (!src || fromTeam === toTeam) return null
    return this.create(toTeam, src.info.name, src.info.description, src.body, { derivedFrom: `${fromTeam}/${slug}` })
  }

  /** Kurzliste für den Prompt: Name, Beschreibung und Pfad. Der Agent liest den Skill nur bei Bedarf. */
  indexText(team: TeamId): string {
    return this.list(team)
      .map((s) => `- ${s.name}: ${s.description} (${join(this.dir(team, s.slug), 'SKILL.md')})`)
      .join('\n')
  }
}
