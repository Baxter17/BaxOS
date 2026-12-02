import type { Project, Task } from '../shared/types'
import { CODE_TEAMS } from './ablage'
import { AM_BRANCH, type ChatArbeit } from './liefern'

/*
 * ORDNER WECHSELN: Ein verbundenes Projekt auf einen anderen lokalen Klon desselben GitHub-Repos umstellen, etwa
 * vom eigenen Klon unter ~/BaxOS/projects auf den Projektordner von Thomas. Kennung und alle Einstellungen bleiben
 * (Arbeitsweise, Hooks, Prüfbefehle, „immer erlauben“, Standard-Skills). Der alte Klon bleibt auf der Platte.
 */

/** Was BaxOS über den gewählten Ordner weiß (aus connectFolder). */
export interface OrdnerKandidat {
  path: string
  repo?: string
  defaultBranch: string
}

export interface WechselLage {
  projekte: Project[]
  arbeit: ChatArbeit[]
  tasks: Task[]
  /** Gleicher Ordner (echter Pfad, unter Windows ohne Groß/Klein). */
  gleich: (a: string, b: string) => boolean
  /** Titel eines Chats für die Meldung. */
  chatTitel?: (chatId: string) => string | undefined
}

/** Fehlersatz, warum das Projekt nicht auf diesen Ordner umgestellt werden kann, sonst ''. */
export function ordnerWechselPruefen(p: Project, neu: OrdnerKandidat, l: WechselLage): string {
  if (l.gleich(neu.path, p.path)) return 'Das ist schon der Ordner dieses Projekts.'
  const anderes = l.projekte.find((x) => x.id !== p.id && l.gleich(x.path, neu.path))
  if (anderes) return `Dieser Ordner ist schon als Projekt „${anderes.name}“ verbunden. Trenne es dort zuerst.`
  if (!p.repo) return 'Ordner wechseln geht nur bei Projekten mit GitHub-Repo. Verbinde den Ordner als neues Projekt.'
  if (!neu.repo) return `Der Ordner hat kein GitHub-Remote (origin). Wähle einen Klon von ${p.repo}.`
  if (neu.repo.toLowerCase() !== p.repo.toLowerCase()) return `Der Ordner ist ein Klon von ${neu.repo}, das Projekt ist ${p.repo}. Wähle einen Klon von ${p.repo}.`
  // Nur Arbeit, die gerade läuft, hält, wartet oder in der Cloud ist, hält den Wechsel auf. Fertige Chats geben ihren
  // Branch beim Wechsel frei (freigeben()); ihre Commits bleiben im alten Klon.
  const name = (chatId?: string): string => (chatId && l.chatTitel?.(chatId)) || 'ein Chat'
  const laufend = l.tasks.filter((t) => t.workspace?.projectId === p.id && AM_BRANCH.includes(t.status))
  if (laufend.length) {
    const liste = [...new Set(laufend.map((t) => `„${name(t.chatId)}“ (${t.workspace!.branch})`))].slice(0, 3).join(', ')
    return `Im alten Ordner wird gerade gearbeitet: ${liste}. Warte, bis das fertig ist, oder brich es ab, dann noch einmal.`
  }
  return ''
}

/** Chats, die beim Wechsel ihren Branch im alten Ordner freigeben (sie arbeiten gerade nicht). */
export function freigeben(p: Project, arbeit: ChatArbeit[]): ChatArbeit[] {
  return arbeit.filter((a) => a.projectId === p.id)
}

/** Hinweis nach dem Wechsel: freigegebene, nicht ausgelieferte Ergebnisse und Branches fertiger Chats bleiben im alten Klon. */
export function wechselHinweis(p: Project, alt: string, tasks: Task[], frei: string[] = []): string {
  // Nur Code-Teams liefern aus: ein fertiges Content-Ergebnis ist kein „nicht ausgeliefertes“.
  const liegen = tasks.filter((t) => CODE_TEAMS.includes(t.team) && t.workspace?.projectId === p.id && t.status === 'freigegeben' && !t.shipped?.merged && !t.shipped?.removed).length
  const teile = [`Umgestellt. Der alte Klon unter ${alt} bleibt auf der Platte, du kannst ihn löschen, wenn du ihn nicht mehr brauchst.`]
  if (frei.length) teile.push(`Fertige Chats arbeiten ab der nächsten Nachricht im neuen Ordner; ihre Branches bleiben im alten Klon: ${frei.slice(0, 3).join(', ')}${frei.length > 3 ? ' …' : ''}.`)
  if (liegen) teile.push(`${liegen === 1 ? '1 freigegebenes, nicht ausgeliefertes Ergebnis liegt' : `${liegen} freigegebene, nicht ausgelieferte Ergebnisse liegen`} dort auf ${liegen === 1 ? 'seinem' : 'ihren'} Branch.`)
  return teile.join(' ')
}
