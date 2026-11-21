import { query } from '@anthropic-ai/claude-agent-sdk'
import type { WorkerEvent, WorkerRequest } from '../shared/types'

// Läuft als Electron-utilityProcess, getrennt von Fenster und Main-Prozess.
const port = (process as unknown as { parentPort: { on(e: 'message', cb: (m: { data: WorkerRequest }) => void): void; postMessage(m: WorkerEvent): void } }).parentPort

let abort: AbortController | null = null

async function run(req: Extract<WorkerRequest, { type: 'run' }>): Promise<void> {
  abort = new AbortController()
  let text = ''
  try {
    const stream = query({
      prompt: req.prompt,
      options: {
        model: req.model,
        systemPrompt: req.systemPrompt,
        cwd: req.cwd,
        additionalDirectories: [req.vaultDir],
        tools: ['Read', 'Glob', 'Grep'],
        allowedTools: ['Read', 'Glob', 'Grep'],
        permissionMode: 'dontAsk',
        settingSources: [],
        maxTurns: 12,
        includePartialMessages: true,
        abortController: abort,
        resume: req.sessionId
      }
    })
    for await (const msg of stream) {
      if (msg.type === 'stream_event') {
        const ev = msg.event
        if (msg.parent_tool_use_id === null && ev.type === 'content_block_delta' && ev.delta.type === 'text_delta') {
          text += ev.delta.text
          port.postMessage({ type: 'delta', text: ev.delta.text })
        }
      } else if (msg.type === 'result') {
        if (msg.subtype !== 'success') {
          port.postMessage({ type: 'error', message: `Lauf abgebrochen (${msg.subtype}). ${msg.errors.join(' ')}`.trim() })
          return
        }
        if (msg.is_error) {
          const hint = /authenticat|login|credential/i.test(msg.result) ? ' Bitte einmal im Terminal „claude login“ ausführen und BaxOS neu starten.' : ''
          port.postMessage({ type: 'error', message: `${msg.result}${hint}` })
          return
        }
        const usage =Object.entries(msg.modelUsage).map(([model, u]) => ({
          model,
          inputTokens: u.inputTokens,
          outputTokens: u.outputTokens,
          cacheReadTokens: u.cacheReadInputTokens,
          cacheWriteTokens: u.cacheCreationInputTokens,
          costUsd: u.costUSD
        }))
        port.postMessage({ type: 'done', text: msg.result || text, sessionId: msg.session_id, usage })
        return
      }
    }
  } catch (err) {
    const message = abort?.signal.aborted ? 'Abgebrochen.' : err instanceof Error ? err.message : String(err)
    port.postMessage({ type: 'error', message })
  } finally {
    abort = null
  }
}

port.on('message', ({ data }) => {
  if (data.type === 'cancel') abort?.abort()
  else if (!abort) void run(data)
})
