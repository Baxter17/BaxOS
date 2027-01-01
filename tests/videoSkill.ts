import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const dir = join(__dirname, '..', 'resources', 'content', 'video-erstellen')
/** Die Anleitung, die das Team bei jedem Video liest. */
export const videoSkill = (): string => readFileSync(join(dir, 'SKILL.md'), 'utf8').replace(/\r\n/g, '\n')
/** Anleitung und alle Nachschlageseiten. */
export const videoSkillGanz = (): string => readdirSync(dir).map((f) => readFileSync(join(dir, f), 'utf8').replace(/\r\n/g, '\n')).join('\n\n')
