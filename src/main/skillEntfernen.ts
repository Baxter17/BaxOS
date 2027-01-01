import { existsSync, lstatSync, readdirSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import type { TeamId } from '../shared/types'
import { readSeedSkills } from './baxosTeam'
import { slugify, type Skills } from './skills'

/*
 * Einen Skill aus genau einem Team entfernen. Der Ordner geht in den Papierkorb des Rechners, nichts wird endgültig
 * gelöscht. Mitgelieferte Skills bleiben: BaxOS würde sie beim nächsten Start wieder anlegen.
 */

/** Mitgelieferte Skills als „team/slug“, aus denselben Ordnern wie beim Start (index.ts). */
export function mitgelieferteSkills(appPath: string): Set<string> {
  const out = new Set<string>(['coding/fehler-untersuchen'])
  const dateien: [TeamId, string][] = [['3d', 'blender'], ['baxos', 'baxos-team']]
  for (const [team, ordner] of dateien) for (const s of readSeedSkills(join(appPath, 'resources', ordner))) out.add(`${team}/${s.slug}`)
  const ordner: [TeamId, string][] = [['content', 'content'], ['content', 'instagram'], ['marketing', 'marketing']]
  for (const [team, o] of ordner) {
    const dir = join(appPath, 'resources', o)
    if (!existsSync(dir)) continue
    for (const name of readdirSync(dir)) for (const s of readSeedSkills(join(dir, name), 'SKILL.md')) out.add(`${team}/${s.slug}`)
  }
  return out
}

/** Entfernt den Skill des Teams. '' oder ein Satz, warum nicht. */
export async function entferneSkill(d: { skills: Pick<Skills, 'list' | 'folder'>; mitgeliefert: Set<string>; papierkorb(pfad: string): Promise<void> }, team: TeamId, slug: string): Promise<string> {
  if (slug !== slugify(slug) || !d.skills.list(team).some((s) => s.slug === slug)) return 'Diesen Skill gibt es im Team nicht mehr.'
  if (d.mitgeliefert.has(`${team}/${slug}`)) return 'Diesen Skill liefert BaxOS mit, er lässt sich nicht entfernen.'
  const dir = resolve(d.skills.folder(team, slug))
  // Nur ein echter Ordner direkt im Team, keine Verknüpfung auf etwas anderes.
  try {
    if (!lstatSync(dir).isDirectory() || lstatSync(dirname(dir)).isSymbolicLink()) return 'Der Skill-Ordner ist eine Verknüpfung. Entfern ihn von Hand.'
    await d.papierkorb(dir)
  } catch {
    return 'Der Skill ließ sich nicht in den Papierkorb legen. Schließ offene Dateien daraus und versuch es noch einmal.'
  }
  return ''
}
