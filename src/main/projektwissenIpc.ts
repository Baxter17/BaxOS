import { ipcMain } from 'electron'
import type { Project, Task, TeamId, WorkerEvent } from '../shared/types'
import type { ProjektWissen, TeamProjektSkills } from '../shared/projektwissenTypes'
import { agentEnv } from './policy'
import { ProbeStore, projektLauf, pruefeProjekt, readProjektWissen, standardAbschnitt, zaehlen, type StandardSkill } from './projektwissen'
import { codingSkills, codingSkillsOf, type Settings } from './settings'
import { CODE_TEAMS } from './ablage'
import { claudeDir, findeSkill } from './terminalKontext'
import type { Skills } from './skills'
import type { TaskSkillExtras } from './prompts'

/*
 * PROJEKTWISSEN: IPC und Verbindung zu Pipeline und Agent-Prozessen. index.ts ruft registerProjektwissen einmal auf
 * und fragt die Rückgabe bei runStep (merke), bei Ereignissen der Agent-Prozesse (event) und beim Auftrag
 * (taskExtras, standardFuer).
 */

export interface ProjektwissenHub {
  /** Ein Ausführer-Lauf startet im Projekt: seine init-Meldung zählt für dieses Projekt. */
  merke(runId: string, projectId: string): void
  /** Ereignis eines Agent-Prozesses. true, wenn es hierher gehörte. */
  event(ev: WorkerEvent): boolean
  /** Standard-Skills und Projekt-Skills für den Abschnitt „Verbindliche Skills“ der Aufgabe. */
  taskExtras(team: TeamId): TaskSkillExtras
  /** Abschnitt mit den Standard-Skills für den Ausführer (Anleitungen der BaxOS-Skills, Namen der Projekt-Skills). */
  standardFuer(task: Pick<Task, 'team'>): string
}

export function registerProjektwissen(d: {
  load: () => Settings
  save: (s: Settings) => void
  probeFile: string
  skills: Skills
  isTeam: (v: unknown) => v is TeamId
  /** Aktives Projekt eines Teams (erstes passendes, Ordner vorhanden). */
  activeProject: (team: TeamId) => Project | null
  /** Bibliothek und Verbindungen neu laden (Skills-Seite, Chat, Verbindungen). */
  changed: () => void
  /** Nur für Tests: Suche nach installierten Skills (Standard: findeSkill in ~/.claude). */
  plugins?: typeof findeSkill
}): ProjektwissenHub {
  const probes = new ProbeStore(d.probeFile)
  const runs = new Map<string, string>()

  const wissen = (p: Project): ProjektWissen => readProjektWissen(p, probes.get(p.id))

  /** Projekt eines Teams, nur wenn sein Wissen geladen wird. */
  const geladen = (team: TeamId): Project | null => {
    const p = d.activeProject(team)
    return p && projektLauf(p.path, p).projekt ? p : null
  }

  const teamSkills = (team: TeamId): TeamProjektSkills | null => {
    const p = geladen(team)
    if (!p) return null
    const w = wissen(p)
    return { project: p.name, skills: w.skills, commands: w.commands }
  }

  const standardOf = (team: TeamId): string[] => d.load().standardSkills?.[team] ?? []

  ipcMain.handle('projektwissen:list', (): ProjektWissen[] => d.load().projects.map(wissen))
  ipcMain.handle('projektwissen:team', (_e, team: unknown) => (d.isTeam(team) ? teamSkills(team) : null))
  ipcMain.handle('projektwissen:hooks', (_e, id: unknown, on: unknown) => {
    const st = d.load()
    const p = st.projects.find((x) => x.id === id)
    if (!p || typeof on !== 'boolean') return
    // Nur ausdrücklich an. Aus heißt: Feld weg, wie bei einem neuen Projekt.
    if (on) p.hooks = true
    else delete p.hooks
    d.save(st)
    d.changed()
  })
  ipcMain.handle('projektwissen:standard', (_e, target: unknown, on: unknown) => {
    if (typeof on !== 'boolean' || !target || typeof target !== 'object') return
    const st = d.load()
    const t = target as { team?: unknown; slug?: unknown; projectId?: unknown; name?: unknown }
    const toggle = (list: string[] | undefined, v: string): string[] => (on ? [...new Set([...(list ?? []), v])] : (list ?? []).filter((x) => x !== v))
    if (d.isTeam(t.team) && typeof t.slug === 'string' && d.skills.list(t.team).some((s) => s.slug === t.slug)) {
      const list = toggle(st.standardSkills?.[t.team], t.slug)
      const all = { ...(st.standardSkills ?? {}), [t.team]: list }
      if (!list.length) delete all[t.team]
      st.standardSkills = Object.keys(all).length ? all : undefined
    } else if (typeof t.projectId === 'string' && typeof t.name === 'string') {
      const p = st.projects.find((x) => x.id === t.projectId)
      if (!p || !readProjektWissen(p).skills.some((s) => s.name === t.name)) return
      const list = toggle(p.standardSkills, t.name)
      if (list.length) p.standardSkills = list
      else delete p.standardSkills
    } else return
    d.save(st)
    d.changed()
  })
  // TERMINAL-KONTEXT: Standard-Skills für Coding, mit dem, was davon installiert gefunden wurde.
  const codingStand = (): { list: string[]; gefunden: { name: string; aufruf: string; quelle: string }[] } => {
    const list = codingSkills(d.load())
    const gefunden = list.flatMap((name) => {
      const g = (d.plugins ?? findeSkill)(claudeDir(), name)
      if (g) return [{ name, aufruf: g.aufruf, quelle: g.quelle === 'plugin' ? 'Plugin' : 'Skill in ~/.claude' }]
      return CODE_TEAMS.some((t) => d.skills.list(t).some((s) => s.slug === name)) ? [{ name, aufruf: name, quelle: 'BaxOS-Skill' }] : []
    })
    return { list, gefunden }
  }
  ipcMain.handle('settings:codingSkills', () => codingStand())
  ipcMain.handle('settings:setCodingSkills', (_e, v: unknown) => {
    const st = d.load()
    st.codingSkills = codingSkillsOf(typeof v === 'string' ? v.split(/[\s,]+/) : v)
    d.save(st)
    d.changed()
    return codingStand()
  })
  ipcMain.handle('projektwissen:pruefen', async (_e, id: unknown): Promise<string> => {
    const p = d.load().projects.find((x) => x.id === id)
    if (!p) return 'Das Projekt gibt es nicht mehr.'
    try {
      const { query } = await import('@anthropic-ai/claude-agent-sdk')
      const r = await pruefeProjekt(query, p, agentEnv(process.env))
      if (typeof r === 'string') return r
      probes.save(p.id, zaehlen(r, readProjektWissen(p), 'pruefen'))
      d.changed()
      return ''
    } catch (err) {
      console.error('Projektwissen prüfen:', err)
      return `Claude Code ließ sich im Projekt nicht starten: ${err instanceof Error ? err.message.slice(0, 200) : String(err)}`
    }
  })

  return {
    merke: (runId, projectId) => {
      runs.set(runId, projectId)
      // Läufe, die nie eine init-Meldung schicken, sollen sich nicht sammeln.
      if (runs.size > 50) runs.delete(runs.keys().next().value as string)
    },
    event: (ev) => {
      if (ev.type !== 'wissen') return false
      const id = runs.get(ev.runId)
      runs.delete(ev.runId)
      const p = id ? d.load().projects.find((x) => x.id === id) : undefined
      if (p) {
        probes.save(p.id, zaehlen(ev, readProjektWissen(p), 'lauf'))
        d.changed()
      }
      return true
    },
    taskExtras: (team) => {
      const s = teamSkills(team)
      return { projekt: s ? [...s.skills, ...s.commands] : [], standard: standardOf(team) }
    },
    standardFuer: (task) => {
      const list: StandardSkill[] = []
      const teamSlugs = new Set(standardOf(task.team))
      // TERMINAL-KONTEXT: Standard-Skills für Coding gelten in jedem Coding-Team. Installierte Plugins und Skills aus
      // ~/.claude gehen vor (wie im Terminal), sonst ein BaxOS-Skill gleichen Namens.
      if (CODE_TEAMS.includes(task.team)) {
        for (const name of codingSkills(d.load())) {
          const g = (d.plugins ?? findeSkill)(claudeDir(), name)
          if (g) {
            list.push({ name: g.aufruf, slug: g.aufruf, quelle: 'team', body: g.body })
            // Derselbe Skill als BaxOS-Skill (früher importiert) stünde sonst doppelt da.
            teamSlugs.delete(g.name)
          } else teamSlugs.add(name)
        }
      }
      for (const slug of teamSlugs) {
        const s = d.skills.list(task.team).find((x) => x.slug === slug)
        if (s) list.push({ name: s.name, slug, quelle: 'team', body: d.skills.body(task.team, slug) })
      }
      const p = geladen(task.team)
      for (const name of p?.standardSkills ?? []) list.push({ name, slug: name, quelle: 'projekt' })
      return standardAbschnitt(list)
    }
  }
}
