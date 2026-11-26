import { dialog, ipcMain, net, type BrowserWindow } from 'electron'
import { readFileSync, statSync } from 'node:fs'
import { basename, dirname } from 'node:path'
import type { TeamId } from '../shared/types'
import type { SkillImportLoad, SkillImportPick } from '../shared/skillImportTypes'
import { ImportError, ImportStage, MAX_ARCHIVE_BYTES, MAX_SKILL_MD_BYTES, installStaged, stageGithub, stageMarkdown, stageZip, type Staged } from './skillImport'
import type { Skills } from './skills'

/*
 * IPC für den Skill-Import („Skills und Lernen“ → Importieren). Eine Zeile in index.ts ruft das auf.
 * Die Vorschau bleibt im Main-Prozess, das Fenster bekommt nur Namen, Pfade und Hinweise.
 */
export function registerSkillImport(d: { win: () => BrowserWindow | null; skills: Skills; isTeam: (v: unknown) => v is TeamId; githubToken: () => string | undefined; changed: () => void }): void {
  const stage = new ImportStage()

  const load = async (make: () => Staged | Promise<Staged>): Promise<SkillImportLoad> => {
    try {
      return stage.put(await make())
    } catch (err) {
      if (err instanceof ImportError) return { error: err.message }
      console.error('Skill-Import:', err)
      return { error: 'Die Quelle konnte nicht gelesen werden.' }
    }
  }

  const fromPath = (file: string): Promise<SkillImportLoad> =>
    load(() => {
      let size: number
      try {
        const st = statSync(file)
        if (!st.isFile()) throw new ImportError('Das ist keine Datei.')
        size = st.size
      } catch (err) {
        throw err instanceof ImportError ? err : new ImportError('Die Datei gibt es nicht mehr.')
      }
      if (/\.zip$/i.test(file)) {
        if (size > MAX_ARCHIVE_BYTES) throw new ImportError(`Die ZIP-Datei ist größer als ${MAX_ARCHIVE_BYTES / 1024 / 1024} MB.`)
        return stageZip(readFileSync(file), basename(file))
      }
      if (/\.(md|markdown)$/i.test(file)) {
        if (size > MAX_SKILL_MD_BYTES) throw new ImportError(`Die Datei ist größer als ${MAX_SKILL_MD_BYTES / 1024 / 1024} MB.`)
        return stageMarkdown(readFileSync(file), basename(file), basename(dirname(file)))
      }
      throw new ImportError('BaxOS übernimmt Skills aus .zip- und .md-Dateien.')
    })

  ipcMain.handle('skillImport:pick', async (_e, kind: unknown) => {
    const win = d.win()
    if (!win || (kind !== 'zip' && kind !== 'datei')) return null
    const pick = await dialog.showOpenDialog(win, {
      title: kind === 'zip' ? 'ZIP mit Skills wählen' : 'SKILL.md wählen',
      properties: ['openFile'],
      filters: kind === 'zip' ? [{ name: 'ZIP-Archiv', extensions: ['zip'] }] : [{ name: 'Markdown', extensions: ['md', 'markdown'] }]
    })
    const file = pick.filePaths[0]
    if (pick.canceled || !file) return null
    return fromPath(file)
  })
  ipcMain.handle('skillImport:path', (_e, file: unknown) => (typeof file === 'string' && file ? fromPath(file) : { error: 'Die Datei hat keinen Pfad auf diesem Rechner.' }))
  ipcMain.handle('skillImport:github', (_e, input: unknown) => (typeof input === 'string' && input.trim() ? load(() => stageGithub(input, { fetch: (u, init) => net.fetch(u, init), token: d.githubToken() })) : { error: 'Gib eine GitHub-Adresse ein, etwa owner/repo.' }))
  ipcMain.handle('skillImport:body', (_e, id: unknown, itemId: unknown) => (typeof id === 'string' && typeof itemId === 'string' ? (stage.get(id)?.items.get(itemId)?.body ?? '') : ''))
  ipcMain.handle('skillImport:install', (_e, id: unknown, picks: unknown) => {
    const st = typeof id === 'string' ? stage.get(id) : null
    if (!st) return { error: 'Die Vorschau ist abgelaufen. Lade die Quelle noch einmal.' }
    const list = Array.isArray(picks) ? picks.filter((p): p is SkillImportPick => !!p && typeof p === 'object' && typeof (p as SkillImportPick).id === 'string') : []
    if (!list.length) return { error: 'Wähl mindestens einen Skill.' }
    const r = installStaged(st, list, { skills: d.skills, isTeam: d.isTeam })
    if (r.installed.length) {
      stage.drop(st.preview.id)
      d.changed()
    }
    return r
  })
  ipcMain.handle('skillImport:cancel', (_e, id: unknown) => {
    if (typeof id === 'string') stage.drop(id)
  })
}
