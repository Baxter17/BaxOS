import { describe, expect, it } from 'vitest'
import { checkHealth, commonDirs, findOnPath, importLoginPath, mergePath, parseShellPath, PATH_MARK, readAuthStatus, shellCommand, type Runner } from '../src/main/health'
import { categoryFromTeam, failedStep, isLoginError, roleName, splitDetails } from '../src/renderer/src/labels'
import { filterNotes, isArchived, noteDate } from '../src/renderer/src/graph/model'
import type { Task } from '../src/shared/types'

describe('Suchpfad aus der Anmelde-Shell', () => {
  it('liest den Pfad zwischen den Markern, Begrüßungstexte stören nicht', () => {
    expect(parseShellPath(`Willkommen!\n${PATH_MARK}/opt/homebrew/bin:/usr/bin${PATH_MARK}`)).toBe('/opt/homebrew/bin:/usr/bin')
    expect(parseShellPath(`${PATH_MARK}/a${PATH_MARK} Tschüss\n${PATH_MARK}/b:/c${PATH_MARK}`)).toBe('/b:/c')
    expect(parseShellPath('kein Marker')).toBeNull()
    expect(parseShellPath(`${PATH_MARK}${PATH_MARK}`)).toBeNull()
    expect(parseShellPath(`${PATH_MARK}/a\n/b${PATH_MARK}`)).toBeNull()
  })
  it('feste Argumentliste, kein Text aus Eingaben', () => {
    expect(shellCommand('/bin/zsh')).toEqual({ cmd: '/bin/zsh', args: ['-ilc', `printf '%s' "${PATH_MARK}\${PATH}${PATH_MARK}"`] })
  })
  // Unter Windows gibt es keine Anmelde-Shell, dort wird der Suchpfad nicht übernommen.
  it.skipIf(process.platform === 'win32')('liefert mit einer echten Shell den Pfad zwischen den Markern', async () => {
    const { execRunner } = await import('../src/main/health')
    const { cmd, args } = shellCommand('/bin/sh')
    const r = await execRunner(cmd, args.map((a) => (a === '-ilc' ? '-c' : a)), { timeout: 4000, env: { PATH: '/usr/bin:/bin' } })
    expect(parseShellPath(r.stdout)).toBe('/usr/bin:/bin')
    expect(shellCommand('/opt/homebrew/bin/fish').args[0]).toBe('-l')
    expect(shellCommand('/opt/homebrew/bin/fish').args[2]).toContain('string join : $PATH')
  })
  it('vereint ohne Doppelte, Shell zuerst', () => {
    expect(mergePath('/opt/homebrew/bin:/usr/bin', '/usr/bin:/bin', ['/usr/local/bin', '/bin'])).toBe('/opt/homebrew/bin:/usr/bin:/bin:/usr/local/bin')
    expect(commonDirs('/Users/t', 'darwin')).toEqual(['/opt/homebrew/bin', '/opt/homebrew/sbin', '/usr/local/bin', '/Users/t/.local/bin'])
    expect(commonDirs('C:\\Users\\t', 'win32')).toEqual([])
  })
  it('übernimmt den Pfad der Shell und behält bei Fehlschlag den alten plus übliche Orte', async () => {
    const env: NodeJS.ProcessEnv = { PATH: '/usr/bin:/bin', SHELL: '/bin/zsh' }
    let seen: string[] = []
    const ok: Runner = async (cmd, args) => {
      seen = [cmd, ...args]
      return { code: 0, stdout: `${PATH_MARK}/opt/homebrew/bin:/usr/bin${PATH_MARK}` }
    }
    expect(await importLoginPath({ env, platform: 'darwin', home: '/Users/t', run: ok })).toBe('uebernommen')
    expect(seen[0]).toBe('/bin/zsh')
    expect(env.PATH).toBe('/opt/homebrew/bin:/usr/bin:/bin:/opt/homebrew/sbin:/usr/local/bin:/Users/t/.local/bin')

    const env2: NodeJS.ProcessEnv = { PATH: '/usr/bin:/bin', SHELL: '/bin/zsh' }
    const slow: Runner = async () => ({ code: 1, stdout: '', timedOut: true })
    expect(await importLoginPath({ env: env2, platform: 'darwin', home: '/Users/t', run: slow })).toBe('ergaenzt')
    expect(env2.PATH).toBe('/usr/bin:/bin:/opt/homebrew/bin:/opt/homebrew/sbin:/usr/local/bin:/Users/t/.local/bin')

    const env3: NodeJS.ProcessEnv = { PATH: '/usr/bin' }
    const boom: Runner = async () => Promise.reject(new Error('kaputt'))
    expect(await importLoginPath({ env: env3, platform: 'linux', home: '/home/t', run: boom })).toBe('ergaenzt')
    expect(env3.PATH).toBe('/usr/bin:/usr/local/bin:/home/t/.local/bin')

    const env4: NodeJS.ProcessEnv = { Path: 'C:\\Windows' }
    expect(await importLoginPath({ env: env4, platform: 'win32', run: ok })).toBe('unveraendert')
  })
})

describe('Programme finden', () => {
  it('sucht im Suchpfad, unter Windows mit Endungen', () => {
    expect(findOnPath('git', { path: '/opt/x:/usr/bin', platform: 'linux', exists: (p) => p === '/usr/bin/git' })).toBe('/usr/bin/git')
    expect(findOnPath('git', { path: '/usr/bin', platform: 'linux', exists: () => false })).toBeNull()
    expect(findOnPath('codex', { path: 'C:\\npm;C:\\Windows', platform: 'win32', exists: (p) => p === 'C:\\npm\\codex.cmd' })).toBe('C:\\npm\\codex.cmd')
  })
})

describe('Selbsttest', () => {
  it('liest den Anmeldestatus ohne Modellaufruf', () => {
    expect(readAuthStatus({ code: 1, stdout: '{"loggedIn": false, "authMethod": "none"}' }).state).toBe('fehlt')
    expect(readAuthStatus({ code: 0, stdout: '{"loggedIn": true, "authMethod": "claude.ai"}' })).toEqual({ state: 'ok', detail: 'Angemeldet mit deinem Claude-Konto.' })
    expect(readAuthStatus({ code: 0, stdout: '{"loggedIn": true, "authMethod": "api_key"}' }).detail).toMatch(/API-Schlüssel/)
    expect(readAuthStatus({ code: 1, stdout: '', missing: true }).state).toBe('unbekannt')
    expect(readAuthStatus({ code: 1, stdout: '', timedOut: true }).detail).toMatch(/beim ersten Auftrag/)
    expect(readAuthStatus({ code: 2, stdout: 'error: unknown command auth' }).state).toBe('unbekannt')
  })
  it('prüft Claude und die Programme mit kurzer Frist', async () => {
    const calls: { cmd: string; args: string[]; timeout: number }[] = []
    const run: Runner = async (cmd, args, o) => {
      calls.push({ cmd, args, timeout: o.timeout })
      return { code: 1, stdout: '{"loggedIn": false}' }
    }
    const r = await checkHealth({ run, claude: '/sdk/claude', find: (n) => (n === 'git' ? '/usr/bin/git' : null), findCode: () => null, path: 'uebernommen' })
    expect(calls).toEqual([{ cmd: '/sdk/claude', args: ['auth', 'status', '--json'], timeout: 8000 }])
    expect(r.items.map((i) => [i.id, i.state])).toEqual([
      ['claude', 'fehlt'],
      ['git', 'ok'],
      ['codex', 'fehlt'],
      ['whisper', 'fehlt'],
      ['code', 'fehlt']
    ])
    expect(r.path).toBe('uebernommen')
    expect((await checkHealth({ run, claude: null, find: () => null })).items[0].state).toBe('unbekannt')
  })
})

describe('Alltagssprache', () => {
  it('Rollen heißen nach ihrer Aufgabe, gespeicherte Werte bleiben', () => {
    expect(roleName('note', 'Fable')).toBe('Plan')
    expect(roleName('note', 'Haiku')).toBe('Prüfung')
    expect(roleName('note', 'Kritik')).toBe('Kritik')
    expect(roleName('note', 'Master')).toBe('Master')
    expect(roleName('assistant', '')).toBe('Ausführung')
    expect(roleName('assistant', 'Fable')).toBe('Plan')
    expect(roleName('note', 'Planer')).toBe('Plan')
    expect(roleName('assistant', 'Planer')).toBe('Plan')
    expect(roleName('error')).toBe('Fehler')
    expect(roleName('user')).toBe('Du')
  })
  it('Technik wandert in die Details', () => {
    expect(splitDetails('Plan steht (Stufe M, Modell sonnet). Geprüft wird:\n• A')).toEqual({ main: 'Plan steht.', details: ['Stufe M', 'Modell sonnet', 'Geprüft wird: A'] })
    expect(splitDetails('Workflow „X“ gestartet, ohne neuen Plan (Modell opus, von dir gewählt).')).toEqual({ main: 'Workflow „X“ gestartet, ohne neuen Plan.', details: ['Modell opus', 'von dir gewählt'] })
    expect(splitDetails('Arbeits-Branch baxos/abc im Projekt ImmoMVP App.')).toEqual({ main: 'Arbeitet auf einem eigenen Stand im Projekt ImmoMVP App.', details: ['Branch baxos/abc'] })
    expect(splitDetails('Neuer Versuch mit opus.')).toEqual({ main: 'Neuer Versuch mit einem anderen Modell.', details: ['Modell opus'] })
    expect(splitDetails('Aufgabe verworfen.')).toEqual({ main: 'Aufgabe verworfen.', details: [] })
  })
  it('erkennt Anmeldefehler, aber nicht das Wort Login in einer Aufgabe', () => {
    expect(isLoginError('Authentication error · This may be a temporary network issue')).toBe(true)
    expect(isLoginError('Invalid API key · Please run /login')).toBe(true)
    expect(isLoginError('Bitte einmal im Terminal „claude login“ ausführen')).toBe(true)
    expect(isLoginError('Ergänze in der Login-Maske ein Feld')).toBe(false)
    expect(isLoginError('Der Agent-Prozess wurde unerwartet beendet.')).toBe(false)
  })
})

describe('Aufgabenpanel: gescheiterter Schritt', () => {
  const t = (p: Partial<Task>): Task => ({ id: '1', team: 'coding', text: 'x', status: 'fehler', attempts: 0, tokens: 0, budget: 1, createdAt: '', ...p })
  const plan = { komplexitaet: 'S' as const, modell: 'standard' as const, kriterien: [], auftrag: 'x' }
  it('leitet den Schritt aus dem Zustand ab', () => {
    expect(failedStep(t({}))).toBe(0)
    expect(failedStep(t({ plan, attempts: 1 }))).toBe(1)
    expect(failedStep(t({ plan, result: 'r', attempts: 1 }))).toBe(2)
    expect(failedStep(t({ status: 'ausfuehrung', plan }))).toBeNull()
  })
  it('nimmt die Angabe der Pipeline, wenn es sie gibt', () => {
    expect(failedStep(t({ plan, failedStep: 'kritik' }))).toBe(2)
    expect(failedStep(t({ plan, failedStep: 'ausfuehrung' }))).toBe(1)
  })
})

describe('Board und Gedächtnis', () => {
  it('Kategorie aus dem Team, nur wenn keine andere bestimmt ist', () => {
    expect(categoryFromTeam({ review: true, category: 'Sonstiges', team: 'marketing' })).toBe('Marketing')
    expect(categoryFromTeam({ review: true, category: 'Sonstiges', team: 'design' })).toBe('UI-Design')
    expect(categoryFromTeam({ review: false, category: 'Sonstiges', team: 'marketing' })).toBeNull()
    expect(categoryFromTeam({ review: true, category: 'Motion', team: 'marketing' })).toBeNull()
    expect(categoryFromTeam({ review: true, category: 'Sonstiges', team: 'assistenz' })).toBeNull()
    expect(categoryFromTeam({ review: true, category: 'Sonstiges' })).toBeNull()
  })
  it('Archiv standardmäßig ausgeblendet, Filter nach Team und Art', () => {
    const list = [
      { id: 'a', team: 'coding', type: 'fact', tags: [] },
      { id: 'b', team: 'coding', type: 'session', tags: [], archiv: true },
      { id: 'c', team: 'design', type: 'fact', tags: ['archiv'] },
      { id: 'd', team: 'design', type: 'decision', tags: [] }
    ]
    expect(filterNotes(list, { team: '', type: '', archive: false }).map((n) => n.id)).toEqual(['a', 'd'])
    expect(filterNotes(list, { team: '', type: '', archive: true }).map((n) => n.id)).toEqual(['a', 'b', 'c', 'd'])
    expect(filterNotes(list, { team: 'design', type: 'decision', archive: false }).map((n) => n.id)).toEqual(['d'])
    expect(isArchived({ id: 'x', path: 'teams/coding/archiv/x.md' } as never)).toBe(true)
    expect(noteDate({ updated: '2026-11-21' })).toBe('21.11.2026')
    expect(noteDate({})).toBe('')
  })
})
