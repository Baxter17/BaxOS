import { existsSync, mkdirSync, readFileSync, readdirSync, appendFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import type { SkillInfo, SkillOutcome, TeamId } from '../shared/types'
import { isObject, readJson, writeFileAtomic, writeJson } from './store'

/** Erst ab so vielen Aufgaben je Version wird die Erfolgsquote zweier Versionen verglichen. */
export const REGRESSION_MIN_RUNS = 5
/** Um so viel (Anteil, 0,2 = 20 Prozentpunkte) muss die neue Version schlechter sein, damit ein Hinweis kommt. */
export const REGRESSION_DROP = 0.2

interface SkillStats {
  /** Aufgaben und bestandene Prüfungen je Version. */
  versions: Record<string, SkillOutcome>
  /** Version, zu der schon ein Hinweis auf eine schlechtere Quote kam. */
  warned?: string
}

const rate = (o: SkillOutcome): number => (o.runs ? o.passed / o.runs : 0)

/**
 * Vergleicht die aktuelle Version mit der vorherigen. Ein Hinweis entsteht erst, wenn beide genug Läufe haben
 * und die aktuelle deutlich seltener besteht.
 */
export function findRegression(outcomes: Record<string, SkillOutcome>, versions: string[], current: string, minRuns = REGRESSION_MIN_RUNS, drop = REGRESSION_DROP): SkillInfo['regression'] {
  const i = versions.indexOf(current)
  if (i < 1) return undefined
  const previous = versions[i - 1]
  const now = outcomes[current]
  const before = outcomes[previous]
  if (!now || !before || now.runs < minRuns || before.runs < minRuns) return undefined
  if (rate(now) > rate(before) - drop) return undefined
  return { previous, current: now, before }
}

/** Woher eine Skill-Änderung stammt. */
export interface SkillSource {
  /** Eine Aufgabe, die du gestellt hast und die freigegeben wurde. */
  approvedTask: boolean
  /** Die Aufgabe hat Inhalte aus dem Netz gelesen (Webseiten, Browser, Videos). undefined heißt unbekannt. */
  webContent?: boolean
}

/**
 * Darf eine Skill-Änderung ohne Rückfrage übernommen werden? Nur aus einer freigegebenen Aufgabe,
 * die nachweislich keinen Webinhalt gelesen hat. Alles andere, auch Unbekanntes, wird ein Vorschlag:
 * fremder Text darf nie ungesehen zu einer Arbeitsanweisung für die Teams werden.
 */
export const autoApplySkill = (src: SkillSource): boolean => src.approvedTask && src.webContent === false

export const slugify = (s: string): string =>
  s
    .toLowerCase()
    .replace(/ä/g, 'ae')
    .replace(/ö/g, 'oe')
    .replace(/ü/g, 'ue')
    .replace(/ß/g, 'ss')
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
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

  /** Ordner eines Skills (für mitgelieferte Daten neben der SKILL.md). */
  folder(team: TeamId, slug: string): string {
    return this.dir(team, slug)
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
    const version = meta.version || '1.0.0'
    const outcomes = this.stats(team, slug).versions
    const regression = findRegression(outcomes, versions, version)
    return { info: { team, name: meta.name || slug, slug, description: meta.description || '', version, updated: meta.updated || '', versions, derivedFrom: meta.derived_from || undefined, outcomes, ...(regression ? { regression } : {}) }, body: m ? text.slice(m[0].length).trim() : text.trim() }
  }

  private statsFile(team: string, slug: string): string {
    return join(this.dir(team, slug), 'stats.json')
  }

  /** Erfolg je Version, neben dem Skill in stats.json, nicht im Skill-Text. */
  private stats(team: string, slug: string): SkillStats {
    const s = readJson<SkillStats>(this.statsFile(team, slug), { versions: {} }, { valid: (v): v is SkillStats => isObject(v) && isObject(v.versions) })
    return { ...s, versions: { ...s.versions } }
  }

  /**
   * Erfasst den Ausgang einer Aufgabe für jeden genannten Skill des Teams (Name oder Kurzname), gezählt bei der aktuellen Version.
   * Gibt die Skills zurück, deren aktuelle Version gerade erstmals deutlich schlechter abschneidet als die vorherige.
   */
  recordSkillOutcome(team: TeamId, slugs: string[], passed: boolean): SkillInfo[] {
    const warn: SkillInfo[] = []
    for (const slug of new Set(slugs.map(slugify))) {
      const cur = this.parse(team, slug)
      if (!cur) continue
      const s = this.stats(team, slug)
      const v = cur.info.version
      const o = s.versions[v] ?? { runs: 0, passed: 0 }
      s.versions[v] = { runs: o.runs + 1, passed: o.passed + (passed ? 1 : 0) }
      const info = this.parse(team, slug)!.info
      const reg = findRegression(s.versions, info.versions, v)
      if (reg && s.warned !== v) {
        s.warned = v
        warn.push({ ...info, outcomes: s.versions, regression: reg })
      }
      writeJson(this.statsFile(team, slug), s)
    }
    return warn
  }

  private write(info: Omit<SkillInfo, 'versions'>, body: string, change: string): SkillInfo {
    const dir = this.dir(info.team, info.slug)
    mkdirSync(join(dir, 'versions'), { recursive: true })
    const head = ['---', `name: ${one(info.name)}`, `description: ${one(info.description)}`, `version: ${info.version}`, `team: ${info.team}`, `updated: ${info.updated}`, info.derivedFrom ? `derived_from: ${info.derivedFrom}` : '', '---'].filter(Boolean).join('\n')
    // Erst die Version, dann SKILL.md: bricht es dazwischen ab, bleibt die bisherige Fassung gültig.
    writeFileAtomic(join(dir, 'versions', `${info.version}.md`), `${body.trim()}\n`)
    writeFileAtomic(join(dir, 'SKILL.md'), `${head}\n\n${body.trim()}\n`)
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

  /**
   * Skill von außen übernehmen (Import). Neu in Version 1.0.0; gibt es den Namen im Team schon, wird er eine neue
   * Unterversion mit neuer Anleitung und Beschreibung. Name bleibt wie er ist. Gleicher Inhalt erzeugt keine Version,
   * außer filesChanged: dann haben sich Dateien neben der SKILL.md geändert (etwa ein Skript).
   */
  install(team: TeamId, name: string, description: string, body: string, change: string, today?: string, filesChanged = false): { info: SkillInfo; updated: boolean; unchanged: boolean } | null {
    if (!one(name) || !body.trim()) return null
    const slug = slugify(name)
    const date = today ?? new Date().toISOString().slice(0, 10)
    const desc = one(description).slice(0, 200)
    const cur = this.parse(team, slug)
    if (!cur) return { info: this.write({ team, name: one(name).slice(0, 60), slug, description: desc, version: '1.0.0', updated: date }, body, change), updated: false, unchanged: false }
    if (!filesChanged && cur.body === body.trim() && (!desc || cur.info.description === desc)) return { info: cur.info, updated: true, unchanged: true }
    const [maj, min] = cur.info.version.split('.').map(Number)
    return { info: this.write({ ...cur.info, description: desc || cur.info.description, version: `${maj}.${min + 1}.0`, updated: date }, body, change), updated: true, unchanged: false }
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
