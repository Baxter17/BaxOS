// Tauscht beim Start den Programmcode gegen ein heruntergeladenes Update und nimmt es zurück, wenn der Start
// danach nicht bestätigt wurde. Reines Node ohne Abhängigkeiten: läuft vor allem anderen (boot.mjs) und in Tests.
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

/** Ordner, die ein Update ersetzt. */
export const UPDATE_DIRS = ['out', 'resources']
const STATE = 'update-state.json'

/** @returns {{ pending?: { version: string }, starting?: { version: string, prevVersion: string }, rolledBack?: string }} */
export function readState(root) {
  try {
    const v = JSON.parse(readFileSync(join(root, STATE), 'utf8'))
    return v && typeof v === 'object' ? v : {}
  } catch {
    return {}
  }
}

export function writeState(root, state) {
  writeFileSync(join(root, STATE), JSON.stringify(state, null, 2), 'utf8')
}

function setVersion(root, version) {
  const file = join(root, 'package.json')
  const pkg = JSON.parse(readFileSync(file, 'utf8'))
  const prev = String(pkg.version ?? '')
  pkg.version = version
  writeFileSync(file, JSON.stringify(pkg, null, 2), 'utf8')
  return prev
}

/**
 * Vor dem Laden des Programms: ein wartendes Update einsetzen oder ein nicht bestätigtes zurücknehmen.
 * @returns {{ applied?: string, rolledBack?: string }}
 */
export function applyPending(root) {
  const state = readState(root)
  // Der letzte Start nach einem Update wurde nie bestätigt: alte Fassung zurückholen.
  if (state.starting) {
    const { version, prevVersion } = state.starting
    for (const dir of UPDATE_DIRS) {
      const prev = join(root, `${dir}.prev`)
      if (!existsSync(prev)) continue
      rmSync(join(root, `${dir}.bad`), { recursive: true, force: true })
      if (existsSync(join(root, dir))) renameSync(join(root, dir), join(root, `${dir}.bad`))
      renameSync(prev, join(root, dir))
    }
    if (prevVersion) setVersion(root, prevVersion)
    writeState(root, { rolledBack: version })
    return { rolledBack: version }
  }
  if (!state.pending || !existsSync(join(root, 'out.next'))) return {}
  const version = state.pending.version
  for (const dir of UPDATE_DIRS) {
    const next = join(root, `${dir}.next`)
    if (!existsSync(next)) continue
    rmSync(join(root, `${dir}.prev`), { recursive: true, force: true })
    if (existsSync(join(root, dir))) renameSync(join(root, dir), join(root, `${dir}.prev`))
    renameSync(next, join(root, dir))
  }
  const prevVersion = setVersion(root, version)
  writeState(root, { starting: { version, prevVersion } })
  return { applied: version }
}

/** Das Fenster ist geladen: das Update gilt. Die verworfene Fassung eines Rückzugs wird entfernt. */
export function confirmStart(root) {
  const state = readState(root)
  if (!state.starting) return
  for (const dir of UPDATE_DIRS) rmSync(join(root, `${dir}.bad`), { recursive: true, force: true })
  writeState(root, {})
}
