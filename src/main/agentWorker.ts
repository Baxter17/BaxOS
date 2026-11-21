import { createSdkMcpServer, query, tool, type Options } from '@anthropic-ai/claude-agent-sdk'
import { z } from 'zod'
import type { RunRequest, WorkerEvent, WorkerRequest } from '../shared/types'

// Läuft als Electron-utilityProcess, getrennt von Fenster und Main-Prozess.
const port = (process as unknown as { parentPort: { on(e: 'message', cb: (m: { data: WorkerRequest }) => void): void; postMessage(m: WorkerEvent): void } }).parentPort

let abort: AbortController | null = null
const pending = new Map<string, (allow: boolean) => void>()
const rpcs = new Map<string, (result: string) => void>()
let rpcSeq = 0

/** BaxOS-eigene Werkzeuge. Die Daten liegen im Main-Prozess, der Worker fragt dort an. */
function boardServer(runId: string): Options['mcpServers'] {
  const call = (method: string) => async (params: Record<string, unknown>) => {
    const rpcId = `${runId}-${rpcSeq++}`
    const result = await new Promise<string>((resolve) => {
      rpcs.set(rpcId, resolve)
      port.postMessage({ type: 'rpc', runId, rpcId, method, params })
    })
    return { content: [{ type: 'text' as const, text: result }] }
  }
  const kategorie = z.enum(['UI-Design', 'Content', 'Marketing', 'Motion', 'Coding', 'Sonstiges'])
  return {
    baxos: createSdkMcpServer({
      name: 'baxos',
      tools: [
        tool('board_search', 'Sucht Karten im Referenz-Board (Referenzen und Artifacts). Liefert ID, Titel, Art, Kategorie und Kurztext.', { suche: z.string().describe('Suchbegriffe, leer = neueste Karten'), kategorie: kategorie.optional() }, call('board_search')),
        tool('board_get', 'Liest eine Karte vollständig. Bei Bildern kommt der Dateipfad zurück, den du mit Read ansehen kannst.', { id: z.string() }, call('board_get')),
        tool('board_add', 'Legt eine Referenz im Board ab (Text oder Link).', { titel: z.string(), art: z.enum(['text', 'url']), inhalt: z.string().describe('Text oder URL'), kategorie, tags: z.array(z.string()).max(6).optional() }, call('board_add')),
        tool('artifact_save', 'Speichert ein Arbeitsergebnis als Artifact (HTML-Seite, Markdown oder Text). Es erscheint als Tab und als Karte im Board.', { titel: z.string(), art: z.enum(['html', 'markdown', 'text']), inhalt: z.string(), kategorie }, call('artifact_save')),
        tool('image_generate', 'Erzeugt 1 bis 4 Bilder über den Bilddienst von Thomas und legt sie im Referenz-Board ab. Dauert etwa eine Minute pro Bild. Nur nutzen, wenn der Auftrag Bilder verlangt.', { prompt: z.string().describe('Genaue Bildbeschreibung: Motiv, Stil, Licht, Text im Bild'), format: z.enum(['9:16', '1:1', '16:9', '4:5', '3:2']), anzahl: z.number().int().min(1).max(4), kategorie, referenzKarten: z.array(z.string()).max(4).optional().describe('IDs von Bild-Karten aus dem Board als Vorlage') }, call('image_generate')),
        tool('artifact_update', 'Speichert eine neue Version eines vorhandenen Artifacts. Frühere Versionen bleiben erhalten.', { id: z.string(), inhalt: z.string() }, call('artifact_update'))
      ]
    })
  }
}

async function run(req: RunRequest): Promise<void> {
  const { runId } = req
  abort = new AbortController()
  let text = ''
  const autoAllow = req.autoAllow ? new RegExp(req.autoAllow, 'i') : null
  try {
    const options: Options = {
      model: req.model,
      systemPrompt: req.systemPrompt,
      cwd: req.cwd,
      additionalDirectories: [req.vaultDir, ...(req.extraDirs ?? [])],
      tools: req.tools,
      allowedTools: req.boardTools ? [...req.tools, 'mcp__baxos'] : req.tools,
      permissionMode: 'default',
      settingSources: [],
      maxTurns: req.maxTurns,
      includePartialMessages: req.stream,
      abortController: abort,
      resume: req.sessionId,
      mcpServers: { ...(req.mcpServers as Options['mcpServers']), ...(req.boardTools ? boardServer(runId) : {}) },
      extraArgs: req.extraArgs,
      // Eingebaute Lesewerkzeuge sind vorab erlaubt. Alles andere landet hier:
      // lesende Connector-Werkzeuge laufen durch, schreibende brauchen eine Freigabe im Master.
      canUseTool: async (toolName, input) => {
        if (toolName.startsWith('mcp__baxos__')) return { behavior: 'allow', updatedInput: input }
        if (!toolName.startsWith('mcp__')) return { behavior: 'deny', message: 'In BaxOS nicht freigegeben.' }
        if (autoAllow?.test(toolName.split('__').slice(2).join('__'))) return { behavior: 'allow', updatedInput: input }
        const permId = `${runId}-${pending.size}-${Date.now()}`
        const allow = await new Promise<boolean>((resolve) => {
          pending.set(permId, resolve)
          port.postMessage({ type: 'permission', runId, permId, tool: toolName, input: JSON.stringify(input).slice(0, 600) })
        })
        return allow ? { behavior: 'allow', updatedInput: input } : { behavior: 'deny', message: 'Von Thomas abgelehnt.' }
      }
    }
    for await (const msg of query({ prompt: req.prompt, options })) {
      if (msg.type === 'stream_event') {
        const ev = msg.event
        if (msg.parent_tool_use_id === null && ev.type === 'content_block_delta' && ev.delta.type === 'text_delta') {
          text += ev.delta.text
          port.postMessage({ type: 'delta', runId, text: ev.delta.text })
        }
      } else if (msg.type === 'result') {
        if (msg.subtype !== 'success') {
          port.postMessage({ type: 'error', runId, message: `Lauf abgebrochen (${msg.subtype}). ${msg.errors.join(' ')}`.trim() })
          return
        }
        if (msg.is_error) {
          const hint = /authenticat|login|credential/i.test(msg.result) ? ' Bitte einmal im Terminal „claude login“ ausführen und BaxOS neu starten.' : ''
          port.postMessage({ type: 'error', runId, message: `${msg.result}${hint}` })
          return
        }
        const usage = Object.entries(msg.modelUsage).map(([model, u]) => ({
          model,
          inputTokens: u.inputTokens,
          outputTokens: u.outputTokens,
          cacheReadTokens: u.cacheReadInputTokens,
          cacheWriteTokens: u.cacheCreationInputTokens,
          costUsd: u.costUSD
        }))
        port.postMessage({ type: 'done', runId, text: msg.result || text, sessionId: msg.session_id, usage })
        return
      }
    }
    port.postMessage({ type: 'error', runId, message: 'Der Lauf endete ohne Ergebnis.' })
  } catch (err) {
    const message = abort?.signal.aborted ? 'Abgebrochen.' : err instanceof Error ? err.message : String(err)
    port.postMessage({ type: 'error', runId, message })
  } finally {
    for (const resolve of pending.values()) resolve(false)
    pending.clear()
    for (const resolve of rpcs.values()) resolve('Abgebrochen.')
    rpcs.clear()
    abort = null
  }
}

port.on('message', ({ data }) => {
  if (data.type === 'cancel') abort?.abort()
  else if (data.type === 'permission-reply') {
    pending.get(data.permId)?.(data.allow)
    pending.delete(data.permId)
  } else if (data.type === 'rpc-reply') {
    rpcs.get(data.rpcId)?.(data.result)
    rpcs.delete(data.rpcId)
  } else if (!abort) void run(data)
  else port.postMessage({ type: 'error', runId: data.runId, message: 'Der Agent-Prozess ist noch beschäftigt.' })
})
