import type { IpcMain } from 'electron'
import { relative, resolve, sep } from 'node:path'
import type { AttentionItem, Card, Lane, Task, TeamId } from '../shared/types'
import { laneTeam } from '../shared/types'
import { TEAMS } from '../shared/types'
import type { AssetSource, CanvasElement, DraftAnswerInput, ElementPatch } from '../shared/canvasTypes'
import { STATE_LABEL } from '../shared/canvasTypes'
import { Canvas, ELEMENT_ID, type WriteCtx } from './canvas'
import { DesignSystems, findTokenFiles, systemBrief, systemDetail } from './designSystem'
import { DraftGate, nurEntwurf, UI_TEAMS, uiSteps } from './draftGate'
import type { Board } from './board'

/*
 * Verdrahtung von Canvas, Design-Systemen und Entwurfs-Sperre mit dem Main-Prozess: Werkzeuge der
 * Agents, IPC fürs Fenster, Freigabe „Entwurf ansehen“ im Master. index.ts ruft nur diese Funktionen.
 */

export interface HubDeps {
  root: string
  board: Board
  attention: { add(item: Omit<AttentionItem, 'id' | 'at'>): AttentionItem; resolve(id: string, action: string): AttentionItem | null; close(id: string, reason: string): void; list(): AttentionItem[] }
  /** Aktuelle Aufgabe eines Teams. */
  task(team: Lane): Task | null
  taskById(id: string): Task | null
  pause(team: Lane, reason: string): void
  /** Lässt die Aufgabe weiterlaufen, wenn keine andere Freigabe des Teams mehr offen ist. */
  unpauseIfIdle(team: Lane): void
  /** Thomas hat einen Entwurf freigegeben: gilt als Freigabe der Anfrage. */
  freigegeben?(taskId: string): void
  /** ENTWURF: Entwurf eines Teams, das nur entwirft, ist freigegeben: BaxOS startet die Umsetzung im Coding. */
  umsetzen?(elementIds: string[], from: { team: TeamId; chatId?: string }): void
  say(team: TeamId, role: 'note' | 'error', who: string, text: string, chatId?: string): void
  /** Nachricht ans Fenster. */
  emit(channel: string, ...args: unknown[]): void
  /** Verbundenes Projekt eines Teams. */
  projectFor(team: TeamId): { id: string; name: string; path: string; flutter?: boolean } | null
  projects(): { id: string; name: string; path: string }[]
  pickFile(): Promise<string | null>
  copy(text: string): void
  /** Bereich des Fensters als Bild in die Zwischenablage. */
  copyImage(rect: { x: number; y: number; width: number; height: number }): Promise<string>
  /** Bilddienst einer erzeugten Karte, soweit bekannt. */
  generatedProvider?(cardId: string): string | undefined
}

const isTeam = (v: unknown): v is TeamId => TEAMS.some((t) => t.id === v)
const teamName = (t: TeamId): string => TEAMS.find((x) => x.id === t)?.name ?? t
const str = (v: unknown, max = 4000): string => (typeof v === 'string' ? v.slice(0, max) : '')

/** Herkunft einer Datei aus den Daten des Boards. Nur, was dort strukturiert steht. */
export function boardResolver(board: Pick<Board, 'cards' | 'card' | 'blocks'>, provider?: (cardId: string) => string | undefined) {
  return (ref: string, hint?: { cardId?: string; blockId?: string }): Omit<AssetSource, 'ref' | 'by' | 'at' | 'taskId'> | null => {
    const hinted = hint?.cardId ? board.card(hint.cardId) : null
    const card: Card | null | undefined = hinted && (hinted.asset === ref || hinted.poster === ref) ? hinted : board.cards().find((c) => c.asset === ref || c.poster === ref)
    if (!card) return null
    const block = (hint?.blockId ? board.blocks().find((b) => b.id === hint.blockId && b.cards.includes(card.id)) : undefined) ?? undefined
    const base = { cardId: card.id, cardTitle: card.title, ...(card.origin || card.url ? { cardOrigin: card.origin ?? card.url } : {}) }
    if (block) return { kind: 'baustein', ...base, blockId: block.id, blockName: block.name }
    if (card.source === 'generiert') {
      const p = provider?.(card.id)
      return { kind: 'erzeugt', ...base, ...(p ? { provider: p } : {}) }
    }
    return { kind: 'karte', ...base }
  }
}

export function createCanvasHub(d: HubDeps) {
  const canvas = new Canvas(d.root, boardResolver(d.board, d.generatedProvider))
  const systems = new DesignSystems(d.root)
  const gate = DraftGate.at(d.root)
  /** Offene Freigaben „Entwurf ansehen“: Master-Eintrag → Antwort an den Agenten. */
  const drafts = new Map<string, { team: TeamId; lane: Lane; taskId?: string; elements: string[]; reply: (text: string) => void }>()
  const changed = (): void => d.emit('canvas:changed')
  /** Elemente, die eine Aufgabe nach der Freigabe gelesen hat: die setzt sie um. */
  const readAfterApproval = new Map<string, Set<string>>()

  const ctxOf = (lane: Lane, p: Record<string, unknown>): WriteCtx => {
    const team = laneTeam(lane)
    const t = d.task(lane)
    const sources = Array.isArray(p.quellen)
      ? p.quellen.filter((q): q is Record<string, unknown> => !!q && typeof q === 'object').map((q) => ({ ref: str(q.datei, 80).replace(/^bax-asset:\/\/a\//, '').toLowerCase(), cardId: str(q.karte, 80) || undefined, blockId: str(q.baustein, 80) || undefined }))
      : undefined
    const fromCard = str(p.nachbau_karte, 80)
    const card = fromCard ? d.board.card(fromCard) : null
    return {
      ...(t ? { task: { id: t.id, team, ...(t.chatId ? { chatId: t.chatId } : {}) } } : {}),
      ...(sources?.length ? { sources } : {}),
      ...(card ? { origin: { kind: 'nachbau' as const, fromCard: card.id, fromCardTitle: card.title } } : {})
    }
  }

  const noteUsed = (lane: Lane, used: { id: string; name: string }[]): void => {
    const t = d.task(lane)
    if (!t || !used.length) return
    const list = [...(t.canvasUsed ?? [])]
    for (const u of used) if (!list.some((x) => x.id === u.id)) list.push(u)
    t.canvasUsed = list
  }

  /** Das Design-System, das für ein Team gilt: Standard seines Projekts, sonst das einzige. */
  const systemFor = (team: TeamId) => systems.forProject(d.projectFor(team)?.id)

  /** Werkzeuge der Agents. Gibt immer einen kurzen Text zurück. */
  function rpc(lane: Lane, method: string, p: Record<string, unknown>): string {
    // PARALLEL: lane = Spur des Laufs, team = Team dahinter.
    const team = laneTeam(lane)
    if (method === 'canvas_gate') {
      const t = d.task(lane)
      if (!gate.locked(t)) return 'frei'
      // „Umsetzen lassen“ mit schon freigegebenen Elementen: der Entwurf ist freigegeben.
      const refs = t ? approvedRefs(t) : []
      if (t && refs.length) {
        gate.approve(t.id, team, refs)
        return 'frei'
      }
      return 'gesperrt'
    }
    if (method === 'canvas_blocked') {
      const t = d.task(lane)
      const files = Array.isArray(p.files) ? p.files.filter((x): x is string => typeof x === 'string').slice(0, 6) : []
      if (t && gate.firstBlock(t.id, team)) {
        d.say(team, 'note', 'Master', `Schreibzugriff abgewiesen: ${files.join(', ') || 'Oberflächen-Datei'}. Erst Entwurf, dann Code: das Team legt zuerst einen Entwurf auf dem Canvas an.`, t.chatId)
        d.attention.add({
          team,
          taskId: t.id,
          ...(t.chatId ? { chatId: t.chatId } : {}),
          kind: 'freigabe',
          title: 'Erst Entwurf, dann Code',
          detail: `Das ${teamName(team)}-Team wollte ${files.join(', ') || 'Oberfläche'} ändern, bevor ein Entwurf freigegeben ist. Es legt jetzt einen Entwurf an. Bei Kleinigkeiten kannst du ohne Entwurf weitermachen lassen.`,
          actions: [
            { id: 'draft-wait', label: 'Entwurf abwarten', primary: true },
            { id: 'draft-exempt', label: 'Ohne Entwurf' }
          ]
        })
      }
      return 'ok'
    }
    if (method === 'design_get') {
      const key = str(p.system, 80).trim()
      const s = key ? systems.find(key) : systemFor(team)
      if (!s) {
        const all = systems.all()
        return all.length ? `${key ? 'Design-System nicht gefunden. ' : ''}Vorhanden:\n${all.map((x) => `- ${x.id} | ${x.name} | ${x.tokens.length} Tokens`).join('\n')}` : 'Es gibt noch kein Design-System. Benutze vorhandene Farben des Projekts und sag Thomas, dass er im Board unter Canvas ein Design-System anlegen oder übernehmen kann.'
      }
      return systemDetail(s, canvas.list(), systems.staleness(s))
    }
    const r = canvas.tool(method, p, team, ctxOf(lane, p))
    if (r.used) noteUsed(lane, r.used)
    const t = d.task(lane)
    if (t && method === 'canvas_get' && r.used?.length && (gate.get(t.id)?.approvedAt || approvedRefs(t).length)) {
      const set = readAfterApproval.get(t.id) ?? new Set<string>()
      for (const u of r.used) set.add(u.id)
      readAfterApproval.set(t.id, set)
    }
    if (r.changed && t && (method === 'canvas_add' || method === 'canvas_set')) gate.addElements(t.id, team, r.used?.map((u) => u.id) ?? [])
    if (r.changed || method === 'canvas_get') changed()
    return r.text
  }

  /** Element-IDs aus dem Text einer Freigabe-Frage, die es wirklich gibt. */
  const elementsIn = (text: string): CanvasElement[] => [...new Set(text.match(/\bel-[a-z0-9]{4,24}\b/g) ?? [])].map((id) => canvas.get(id)).filter((e): e is CanvasElement => !!e)

  /** Elemente im Aufgabentext, wenn alle schon freigegeben oder umgesetzt sind. Sonst leer. */
  function approvedRefs(task: Task): string[] {
    // Eine Umsetzung nennt ihre Elemente an der Aufgabe (implement.ts), sonst zählen die im Auftragstext.
    const named = (task.implement?.elements ?? []).map((x) => canvas.get(x.id)).filter((e): e is CanvasElement => !!e)
    const els = named.length ? named : elementsIn(task.text)
    return els.length && els.every((e) => e.state !== 'entwurf') ? els.map((e) => e.id) : []
  }

  /** ask_approval mit Verweis auf Canvas-Elemente ist eine Freigabe „Entwurf ansehen“. */
  function askDraft(lane: Lane, p: Record<string, unknown>, reply: (text: string) => void): boolean {
    const team = laneTeam(lane)
    const text = `${str(p.aktion, 200)}\n${str(p.inhalt, 8000)}`
    const els = elementsIn(text)
    if (!els.length) return false
    const t = d.task(lane)
    const list = els.map((e) => `• ${e.name} (${STATE_LABEL[e.state]}, ${e.w} × ${e.h})`).join('\n')
    const item = d.attention.add({
      team,
      ...(t ? { taskId: t.id } : {}),
      ...(t?.chatId ? { chatId: t.chatId } : {}),
      kind: 'freigabe',
      title: 'Entwurf ansehen',
      detail: `Das ${teamName(team)}-Team hat einen Entwurf auf dem Canvas angelegt. ${nurEntwurf(team) ? 'Nach deiner Freigabe setzt das Coding-Team ihn um' : 'Es setzt erst nach deiner Freigabe um'}:\n${list}${str(p.inhalt, 600).trim() ? `\n\n${str(p.inhalt, 600).trim()}` : ''}`,
      actions: [
        { id: `draft-open:${els[0].id}`, label: 'Entwurf ansehen' },
        { id: 'draft-approve', label: 'Freigeben', primary: true },
        { id: 'draft-change', label: 'Ändern' },
        { id: 'draft-mine', label: 'Meine Änderungen übernehmen' }
      ]
    })
    drafts.set(item.id, { team, lane, taskId: t?.id, elements: els.map((e) => e.id), reply })
    d.pause(lane, 'Wartet auf deine Freigabe des Entwurfs.')
    return true
  }

  /** Antwort auf „Entwurf ansehen“ oder „Erst Entwurf, dann Code“. true = erledigt. */
  function answer(input: DraftAnswerInput, alreadyResolved = false): string {
    const pending = drafts.get(input.itemId)
    const item = d.attention.list().find((i) => i.id === input.itemId)
    if (!pending && item?.title === 'Erst Entwurf, dann Code' && (alreadyResolved || !item.resolved)) {
      if (!alreadyResolved) d.attention.resolve(item.id, input.action === 'skip' ? 'draft-exempt' : 'draft-wait')
      if (input.action === 'skip' && item.taskId) {
        gate.exempt(item.taskId, item.team)
        d.say(item.team, 'note', 'Master', 'Ohne Entwurf: für diese Aufgabe darf das Team Oberfläche direkt ändern.', item.chatId)
      }
      return ''
    }
    if (!pending) return 'Die Frage ist nicht mehr offen.'
    drafts.delete(input.itemId)
    const action = input.action === 'approve' ? 'draft-approve' : input.action === 'change' ? 'draft-change' : input.action === 'mine' ? 'draft-mine' : 'draft-skip'
    if (!alreadyResolved) d.attention.resolve(input.itemId, action)
    const ids = pending.elements.join(', ')
    const chatId = pending.taskId ? d.taskById(pending.taskId)?.chatId : undefined
    if (input.action === 'approve' || input.action === 'skip') {
      if (pending.taskId) gate.approve(pending.taskId, pending.team, pending.elements)
      if (input.action === 'skip' && pending.taskId) gate.exempt(pending.taskId, pending.team)
      if (input.action === 'approve' && pending.taskId) d.freigegeben?.(pending.taskId)
      canvas.setState(pending.elements, 'freigegeben')
      if (nurEntwurf(pending.team)) {
        // ENTWURF: Design ist fertig, die Umsetzung macht Coding (eigener Chat, Prüfung, Ausliefern nach Einwilligung).
        pending.reply(`Freigegeben. Du bist fertig: schreib keinen Code und ändere die freigegebenen Elemente (${ids}) nicht mehr. Fasse in zwei, drei Sätzen zusammen, was freigegeben ist. Das Coding-Team setzt den Entwurf jetzt um.`)
        d.say(pending.team, 'note', 'Master', 'Entwurf freigegeben. Das Coding-Team setzt ihn um.', chatId)
        d.umsetzen?.(pending.elements, { team: pending.team, chatId })
      } else {
        pending.reply(`Freigegeben. Setze jetzt die Fassung um, die auf dem Canvas liegt: lies jedes Element (${ids}) mit canvas_get, es kann Handänderungen von Thomas enthalten. Oberflächen-Dateien sind ab jetzt freigegeben.`)
        d.say(pending.team, 'note', 'Master', 'Entwurf freigegeben. Das Team setzt ihn jetzt um.', chatId)
      }
    } else if (input.action === 'change') {
      const how = (input.text ?? '').trim().slice(0, 1000)
      pending.reply(`Nicht freigegeben. Thomas möchte Änderungen am Entwurf (${ids}): ${how || 'siehe angeheftete Notizen'}. Lies die Elemente mit canvas_get, überarbeite mit canvas_set und frag dann erneut mit ask_approval.`)
      d.say(pending.team, 'note', 'Master', `Entwurf: bitte ändern${how ? `: ${how}` : ''}.`, chatId)
    } else {
      pending.reply(`Nicht freigegeben. Thomas hat den Entwurf (${ids}) selbst von Hand geändert. Lies die Elemente mit canvas_get, übernimm seine Änderungen vollständig (auch in Varianten) und frag dann erneut mit ask_approval.`)
      d.say(pending.team, 'note', 'Master', 'Entwurf: deine Handänderungen werden übernommen.', chatId)
    }
    d.unpauseIfIdle(pending.lane)
    changed()
    return ''
  }

  /** Aus attention:resolve (der Eintrag ist dort schon erledigt): true, wenn es ein Eintrag des Canvas war. */
  function resolveFromMaster(item: AttentionItem, action: string): boolean {
    if (!action.startsWith('draft-')) return false
    if (action.startsWith('draft-open:')) return true
    const map: Record<string, DraftAnswerInput['action']> = { 'draft-approve': 'approve', 'draft-change': 'change', 'draft-mine': 'mine', 'draft-exempt': 'skip', 'draft-wait': 'approve' }
    answer({ itemId: item.id, action: map[action] ?? 'approve' }, true)
    return true
  }

  /** Lauf zu Ende: offene Entwurfs-Fragen des Teams verfallen. */
  function closeStale(lane: Lane): void {
    for (const [id, x] of drafts) {
      if (x.lane !== lane) continue
      drafts.delete(id)
      x.reply('Abgelaufen.')
      d.attention.close(id, 'abgelaufen')
    }
  }

  function hasPending(lane: Lane): boolean {
    return [...drafts.values()].some((x) => x.lane === lane)
  }

  /** Aufgabe geändert: nach der Freigabe gelten umgesetzte Elemente als „umgesetzt“. */
  function onTask(task: Task): void {
    if (task.status !== 'freigegeben' || !task.canvasUsed?.length) return
    const read = readAfterApproval.get(task.id)
    readAfterApproval.delete(task.id)
    // Umgesetzt ist, was die Aufgabe nach der Freigabe gelesen hat (im Projekt) oder per „Umsetzen lassen“ bekam.
    const ids = task.canvasUsed
      .map((u) => canvas.get(u.id))
      .filter((e): e is CanvasElement => !!e && e.state !== 'umgesetzt')
      .filter((e) => (e.implementing?.team === task.team && !!read?.has(e.id)) || (!!task.workspace && !!read?.has(e.id)))
      .map((e) => e.id)
    if (canvas.finishImplementing(ids).length) changed()
  }

  /** Für die Nutzernachricht bei Coding und Design: ungesehene Handänderungen (welche Elemente). */
  function teamBrief(team: TeamId): string {
    if (!UI_TEAMS.includes(team)) return ''
    const list = canvas.unseenHandChanges(team)
    if (!list.length) return ''
    // ENTWURF: Design zieht sie im Entwurf nach, Coding im Code.
    return `Handänderungen von Thomas auf dem Canvas, die dein Team noch nicht kennt: ${list.slice(0, 8).map((e) => `${e.name} (${e.id})`).join(', ')}${list.length > 8 ? ` und ${list.length - 8} weitere` : ''}. Lies sie mit canvas_get und ${nurEntwurf(team) ? 'übernimm sie in deinen Entwurf' : 'zieh sie im Code nach'}.`
  }

  /** Für den Ausführer einer Oberflächen-Aufgabe: System, Handänderungen, feste Schritte. */
  function uiBrief(task: Task): string {
    const proj = d.projectFor(task.team)
    const s = systemFor(task.team)
    const exempt = gate.get(task.id)?.exempt
    const refs = approvedRefs(task)
    return [
      nurEntwurf(task.team)
        ? refs.length
          ? `Der Entwurf ist schon freigegeben (${refs.join(', ')}), das Coding-Team setzt ihn um. Ändere diese Elemente nicht; neue Wünsche legst du als neuen Entwurf an und fragst wieder um Freigabe.`
          : uiSteps(task.team)
        : exempt
          ? 'Thomas hat für diese Aufgabe „Ohne Entwurf“ erlaubt: du darfst Oberfläche direkt ändern, halte dich trotzdem an das Design-System.'
          : refs.length
            ? `Der Entwurf ist schon freigegeben (${refs.join(', ')}). Lies jedes Element mit canvas_get und setze genau diese Fassung im Code um.`
            : uiSteps(task.team),
      s ? systemBrief(s, canvas.list(), !!proj?.flutter) : 'Es gibt noch kein Design-System. Benutze vorhandene Farben des Projekts als CSS-Variablen im Entwurf.',
      teamBrief(task.team)
    ]
      .filter(Boolean)
      .join('\n\n')
  }

  const errText = (r: unknown): string => (typeof r === 'string' ? r : '')

  function register(ipc: IpcMain): void {
    ipc.handle('canvas:state', () => canvas.state())
    ipc.handle('canvas:element', (_e, id: unknown) => (typeof id === 'string' ? canvas.get(id) : null))
    ipc.handle('canvas:addPage', (_e, name: unknown) => {
      const r = canvas.addPage(str(name, 80))
      if (typeof r !== 'string') changed()
      return r
    })
    ipc.handle('canvas:renamePage', (_e, id: unknown, name: unknown, systemId: unknown) => {
      if (typeof id !== 'string') return
      canvas.updatePage(id, { name: str(name, 80), ...(systemId === null || typeof systemId === 'string' ? { systemId: systemId as string | null } : {}) })
      changed()
    })
    ipc.handle('canvas:removePage', (_e, id: unknown, force: unknown) => {
      const r = typeof id === 'string' ? canvas.removePage(id, force === true) : 'Seite nicht gefunden.'
      if (!r) changed()
      return r
    })
    ipc.handle('canvas:add', (_e, pageId: unknown, input: unknown) => {
      const i = (input ?? {}) as Record<string, unknown>
      const r = canvas.add(str(pageId, 40), { name: str(i.name, 80), html: str(i.html, 200000), css: str(i.css, 60000), w: i.w as number, h: i.h as number, x: i.x as number, y: i.y as number, systemId: str(i.systemId, 40) || undefined }, 'du')
      if (typeof r !== 'string') changed()
      return r
    })
    ipc.handle('canvas:update', (_e, id: unknown, patch: unknown) => {
      if (typeof id !== 'string' || !ELEMENT_ID.test(id) || !patch || typeof patch !== 'object') return 'Element nicht gefunden.'
      // Spielbare Pakete setzt nur der Import im Hauptprozess, nie das Fenster.
      const { play: _play, ...rest } = patch as ElementPatch
      const r = canvas.update(id, rest, 'du')
      if (typeof r !== 'string') changed()
      return r
    })
    ipc.handle('canvas:duplicate', (_e, id: unknown) => {
      const r = typeof id === 'string' ? canvas.duplicate(id, 'du') : 'Element nicht gefunden.'
      if (typeof r !== 'string') changed()
      return r
    })
    ipc.handle('canvas:remove', (_e, id: unknown) => {
      if (typeof id !== 'string') return
      canvas.remove(id)
      changed()
    })
    ipc.handle('canvas:pin', (_e, id: unknown, pin: unknown) => {
      const p = (pin ?? {}) as Record<string, unknown>
      const r = typeof id === 'string' ? canvas.pin(id, { x: p.x as number, y: p.y as number, text: str(p.text, 400) }, 'du') : 'Element nicht gefunden.'
      if (typeof r !== 'string') changed()
      return r
    })
    ipc.handle('canvas:pinDone', (_e, id: unknown, pinId: unknown, done: unknown) => {
      if (typeof id !== 'string' || typeof pinId !== 'string') return
      canvas.pinDone(id, pinId, done === true)
      changed()
    })
    ipc.handle('canvas:teamDiff', (_e, id: unknown, team: unknown) => {
      const e = typeof id === 'string' ? canvas.get(id) : null
      if (!e || !isTeam(team)) return ''
      return canvas.teamDiff(e, team)
    })
    ipc.handle('canvas:copy', (_e, text: unknown) => d.copy(str(text, 400000)))
    ipc.handle('canvas:copyImage', (_e, rect: unknown) => {
      const r = (rect ?? {}) as Record<string, unknown>
      const n = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? Math.max(0, Math.round(v)) : 0)
      const box = { x: n(r.x), y: n(r.y), width: Math.min(n(r.width), 6000), height: Math.min(n(r.height), 6000) }
      if (!box.width || !box.height) return Promise.resolve('Das Element ist nicht sichtbar.')
      return d.copyImage(box)
    })
    ipc.handle('canvas:markImplementing', (_e, ids: unknown, team: unknown) => {
      if (!Array.isArray(ids) || !isTeam(team)) return
      canvas.markImplementing(ids.filter((x): x is string => typeof x === 'string').slice(0, 30), team)
      changed()
    })
    ipc.handle('canvas:asTemplate', (_e, id: unknown) => {
      const e = typeof id === 'string' ? canvas.get(id) : null
      if (!e) return 'Element nicht gefunden.'
      const r = d.board.saveBlock({ name: e.name, kind: 'vorlage', purpose: 'Vorlage aus dem Canvas', usage: `Mit canvas_get ${e.id} lesen und als Ausgangspunkt nehmen`, details: `Canvas-Element ${e.id} (${e.name}), ${e.w} × ${e.h} px. Lies es mit canvas_get.`, cards: [], teams: 'alle', standard: false })
      if (typeof r === 'string') return r
      d.emit('board:changed')
      return ''
    })
    ipc.handle('canvas:reveal', (_e, id: unknown) => {
      if (typeof id !== 'string' || !canvas.get(id)) return
      d.emit('menu:command', 'board')
      // Das Board öffnet den Canvas, sobald es angezeigt wird.
      setTimeout(() => d.emit('canvas:reveal', id), 200)
    })
    ipc.handle('canvas:draftAnswer', (_e, input: unknown) => {
      const i = (input ?? {}) as Record<string, unknown>
      const action = i.action === 'approve' || i.action === 'change' || i.action === 'mine' || i.action === 'skip' ? i.action : null
      if (typeof i.itemId !== 'string' || !action) return 'Unbekannte Antwort.'
      return answer({ itemId: i.itemId, action, text: str(i.text, 1000) })
    })
    ipc.handle('canvas:draftExempt', (_e, team: unknown) => {
      const t = isTeam(team) ? d.task(team) : null
      if (!t) return 'Gerade läuft keine Aufgabe in diesem Team.'
      gate.exempt(t.id, t.team)
      d.say(t.team, 'note', 'Master', 'Ohne Entwurf: für diese Aufgabe darf das Team Oberfläche direkt ändern.', t.chatId)
      return ''
    })
    ipc.handle('design:list', () => systems.views(canvas.list()))
    ipc.handle('design:save', (_e, input: unknown) => {
      const r = systems.save((input ?? {}) as Parameters<DesignSystems['save']>[0])
      if (typeof r !== 'string') changed()
      return r
    })
    ipc.handle('design:remove', (_e, id: unknown) => {
      if (typeof id !== 'string') return
      systems.remove(id)
      changed()
    })
    ipc.handle('design:pickFile', () => d.pickFile())
    ipc.handle('design:candidates', (_e, projectId: unknown) => {
      const proj = typeof projectId === 'string' ? d.projects().find((p) => p.id === projectId) : undefined
      return proj ? findTokenFiles(proj.path).map((file) => ({ file, rel: relative(proj.path, file).split(sep).join('/') })) : []
    })
    ipc.handle('design:import', (_e, input: unknown) => {
      const i = (input ?? {}) as Record<string, unknown>
      const proj = typeof i.projectId === 'string' ? d.projects().find((p) => p.id === i.projectId) : undefined
      let file = str(i.file, 2000)
      // Datei aus dem Projekt: nur relativ und nur innerhalb des Projektordners.
      const rel = str(i.rel, 1000)
      if (!file && proj && rel) {
        const abs = resolve(proj.path, rel)
        if (abs !== proj.path && !abs.startsWith(proj.path + sep)) return 'Die Datei liegt nicht im Projekt.'
        file = abs
      }
      if (!file && proj) file = findTokenFiles(proj.path)[0] ?? ''
      if (!file) return proj ? `Im Projekt ${proj.name} fand sich keine Token-Datei (DesignTokens.dart, theme.dart, tokens.css, tokens.json). Wähle die Datei selbst.` : 'Wähle ein Projekt oder eine Datei.'
      const r = systems.importFile(file, { systemId: str(i.systemId, 40) || undefined, name: str(i.name, 60) || proj?.name, projectId: proj?.id, base: proj?.path })
      if (typeof r !== 'string') changed()
      return r
    })
  }

  return { canvas, systems, gate, rpc, askDraft, answer, resolveFromMaster, closeStale, hasPending, onTask, teamBrief, uiBrief, register, errText }
}

export type CanvasHub = ReturnType<typeof createCanvasHub>
