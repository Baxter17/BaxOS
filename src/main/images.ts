import { spawn } from 'node:child_process'
import { copyFileSync, existsSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { basename, extname, join } from 'node:path'
import { RATIOS, type Category, type ImageJob, type ImageProviderId, type Ratio, type TeamId } from '../shared/types'
import type { Board } from './board'
import { blockRefs } from './blocks'
import { sniffImage } from './imports'
import { readJson, writeJson } from './store'

export interface GenRequest {
  prompt: string
  ratio: Ratio
  count: number
  /** Dateipfade von Referenzbildern. */
  refs: string[]
}
export type Provider = (req: GenRequest) => Promise<Buffer[]>

/**
 * Wie viele Referenzbilder ein Weg mitnimmt. 0 = keine; dann sagt der Auftrag das, statt still ohne sie
 * zu erzeugen. OpenAI-Bearbeiten nimmt bis zu 16 Bilder, Gemini laut Doku bis zu 3 in guter Qualität,
 * Codex bekommt die Dateien im Arbeitsordner (begrenzt, damit der Auftrag übersichtlich bleibt).
 */
export const REF_LIMIT: Record<ImageProviderId, number> = { openai: 16, gemini: 3, chatgpt: 6, 'chatgpt-browser': 0, 'gemini-browser': 0 }

/** Modelle, deren Weg keine Referenzbilder kennt (OpenAI dall-e-3 hat keinen Bearbeiten-Endpunkt). */
export function refLimit(provider: ImageProviderId, model = ''): number {
  if (provider === 'openai' && /^dall-e-3/i.test(model)) return 0
  return REF_LIMIT[provider]
}

const IMAGE_FILE = /\.(png|jpe?g|webp)$/i
const MIME: Record<string, string> = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp' }

/** OpenAI-Bild-API mit eigenem API-Schlüssel. Abrechnung pro Bild über das OpenAI-Konto. */
export function openaiProvider(apiKey: string, model: string, fetchFn: typeof fetch = fetch): Provider {
  return async (req) => {
    const auth = { Authorization: `Bearer ${apiKey}` }
    let res: Response
    if (req.refs.length) {
      const form = new FormData()
      form.set('model', model)
      form.set('prompt', req.prompt)
      form.set('n', String(req.count))
      form.set('size', RATIOS[req.ratio])
      for (const r of req.refs) form.append('image[]', new Blob([new Uint8Array(readFileSync(r))], { type: MIME[extname(r).toLowerCase()] ?? 'image/png' }), basename(r))
      res = await fetchFn('https://api.openai.com/v1/images/edits', { method: 'POST', headers: auth, body: form })
    } else {
      res = await fetchFn('https://api.openai.com/v1/images/generations', { method: 'POST', headers: { ...auth, 'Content-Type': 'application/json' }, body: JSON.stringify({ model, prompt: req.prompt, n: req.count, size: RATIOS[req.ratio] }) })
    }
    const json = (await res.json().catch(() => null)) as { data?: { b64_json?: string }[]; error?: { message?: string } } | null
    if (!res.ok) throw new Error(`OpenAI meldet Fehler ${res.status}: ${json?.error?.message ?? 'keine Angabe'}`)
    const out = (json?.data ?? []).flatMap((d) => (d.b64_json ? [Buffer.from(d.b64_json, 'base64')] : []))
    if (!out.length) throw new Error('OpenAI hat kein Bild geliefert.')
    return out
  }
}

/**
 * Gemini-Bild-API mit eigenem Schlüssel. Ein Bild je Anfrage, mehrere laufen parallel,
 * Teilerfolge bleiben erhalten.
 */
export function geminiProvider(apiKey: string, model: string, fetchFn: typeof fetch = fetch): Provider {
  const one = async (req: GenRequest): Promise<Buffer> => {
    const parts: Record<string, unknown>[] = [{ text: req.prompt }]
    for (const r of req.refs) parts.push({ inlineData: { mimeType: MIME[extname(r).toLowerCase()] ?? 'image/png', data: readFileSync(r).toString('base64') } })
    // imageConfig.aspectRatio ist nicht gegen die echte API geprüft. Lehnt Google das Feld ab,
    // kommt die Fehlermeldung unten im Klartext beim Nutzer an.
    const body = { contents: [{ parts }], generationConfig: { responseModalities: ['IMAGE'], imageConfig: { aspectRatio: req.ratio } } }
    const res = await fetchFn(`https://generativelanguage.googleapis.com/v1/models/${encodeURIComponent(model)}:generateContent`, { method: 'POST', headers: { 'x-goog-api-key': apiKey, 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
    type Part = { inlineData?: { data?: string }; inline_data?: { data?: string } }
    const json = (await res.json().catch(() => null)) as { candidates?: { content?: { parts?: Part[] }; finishReason?: string }[]; error?: { message?: string } } | null
    if (!res.ok) throw new Error(`Gemini meldet Fehler ${res.status}: ${json?.error?.message ?? 'keine Angabe'}`)
    const data = (json?.candidates?.[0]?.content?.parts ?? []).map((p) => p.inlineData?.data ?? p.inline_data?.data).find((d): d is string => !!d)
    if (!data) throw new Error(`Gemini hat kein Bild geliefert${json?.candidates?.[0]?.finishReason ? ` (${json.candidates[0].finishReason})` : ''}.`)
    return Buffer.from(data, 'base64')
  }
  return async (req) => {
    const results = await Promise.allSettled(Array.from({ length: req.count }, () => one(req)))
    const ok = results.flatMap((r) => (r.status === 'fulfilled' ? [r.value] : []))
    if (!ok.length) throw (results[0] as PromiseRejectedResult).reason
    return ok
  }
}

const claimed = new Set<string>()

/** Neueste Bilddatei unter einem Ordner, die seit einem Zeitpunkt entstanden ist. */
function newestSince(dir: string, since: number, depth = 3): string | null {
  if (!existsSync(dir)) return null
  let best: { p: string; t: number } | null = null
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    const st = statSync(p)
    if (st.isDirectory()) {
      if (depth > 0) {
        const sub = newestSince(p, since, depth - 1)
        if (sub && (!best || statSync(sub).mtimeMs > best.t)) best = { p: sub, t: statSync(sub).mtimeMs }
      }
    } else if (IMAGE_FILE.test(name) && st.mtimeMs >= since && !claimed.has(p) && (!best || st.mtimeMs > best.t)) best = { p, t: st.mtimeMs }
  }
  return best?.p ?? null
}

/**
 * ChatGPT-Abo über die offizielle Codex-CLI von OpenAI (einmalig „codex login“ mit dem ChatGPT-Konto).
 * Jedes Bild läuft als eigener Aufruf in einem leeren Arbeitsordner. Der Prompt steht in einer Datei,
 * damit keine Nutzereingabe auf der Kommandozeile landet.
 */
/**
 * Arbeitsordner für einen Codex-Aufruf: Referenzbilder als ref-1.png … hineinkopieren, im Auftrag nennen
 * und mit -i anhängen. Gibt Ordner und Argumentliste zurück.
 */
export function codexWorkdir(req: GenRequest): { dir: string; refs: string[]; args: string[] } {
  const dir = mkdtempSync(join(tmpdir(), 'baxos-bild-'))
  const refs = req.refs.map((r, i) => {
    const name = `ref-${i + 1}${extname(r).toLowerCase() || '.png'}`
    copyFileSync(r, join(dir, name))
    return name
  })
  const orient = req.ratio === '1:1' ? 'square' : ['9:16', '4:5'].includes(req.ratio) ? 'portrait' : 'landscape'
  writeFileSync(
    join(dir, 'AUFTRAG.md'),
    [
      'Use the $imagegen image generation tool to generate exactly one image.',
      `Prompt:\n${req.prompt}`,
      `Aspect ratio: ${req.ratio} (${orient}).`,
      refs.length ? `Use these attached files as visual references: ${refs.map((r) => `./${r}`).join(', ')}.` : '',
      'Save the result as ./bild.png in the current directory. Do not create or change any other file. Do not write code.'
    ]
      .filter(Boolean)
      .join('\n\n'),
    'utf8'
  )
  const args = ['exec', '-C', dir, '-s', 'workspace-write', '--skip-git-repo-check', ...refs.flatMap((r) => ['-i', r]), 'Read the file AUFTRAG.md and follow it exactly.']
  return { dir, refs, args }
}

export function codexProvider(bin = 'codex', timeoutMs = 6 * 60 * 1000): Provider {
  const one = (req: GenRequest): Promise<Buffer> =>
    new Promise((resolve, reject) => {
      const started = Date.now() - 1000
      const { dir, args } = codexWorkdir(req)
      // Unter Windows ist codex ein .cmd-Skript und braucht die Shell. Alle Argumente sind feste Texte oder selbst erzeugte Pfade.
      const win = process.platform === 'win32'
      const child = win ? spawn([bin, ...args.map((a) => (/[\s]/.test(a) ? `"${a}"` : a))].join(' '), { cwd: dir, shell: true, windowsHide: true }) : spawn(bin, args, { cwd: dir })
      let err = ''
      child.stderr?.on('data', (d: Buffer) => (err = (err + d.toString()).slice(-600)))
      child.stdout?.on('data', () => {})
      const timer = setTimeout(() => child.kill(), timeoutMs)
      child.on('error', (e: NodeJS.ErrnoException) => {
        clearTimeout(timer)
        reject(new Error(e.code === 'ENOENT' ? 'Die Codex-CLI von OpenAI ist auf diesem Rechner nicht installiert. Sie wird für Bilder über das ChatGPT-Abo gebraucht.' : `Codex ließ sich nicht starten: ${e.message}`))
      })
      child.on('close', (code) => {
        clearTimeout(timer)
        const local = readdirSync(dir).filter((f) => IMAGE_FILE.test(f) && !f.startsWith('ref-'))
        const file = local.length ? join(dir, local[0]) : newestSince(join(process.env.CODEX_HOME ?? join(homedir(), '.codex'), 'generated_images'), started)
        if (file) {
          claimed.add(file)
          return resolve(readFileSync(file))
        }
        const hint = /login|auth|sign in|401/i.test(err) ? ' Bitte einmal im Terminal „codex login“ mit deinem ChatGPT-Konto ausführen.' : /limit|quota|429/i.test(err) ? ' Das Bildkontingent deines ChatGPT-Abos ist vermutlich aufgebraucht.' : ''
        reject(new Error(`Codex hat kein Bild geliefert${code ? ` (Code ${code})` : ''}.${hint}${win && /not recognized/i.test(err) ? ' Die Codex-CLI ist nicht installiert.' : ''}`))
      })
    })
  return async (req) => {
    const results = await Promise.allSettled(Array.from({ length: req.count }, () => one(req)))
    const ok = results.flatMap((r) => (r.status === 'fulfilled' ? [r.value] : []))
    if (!ok.length) throw (results[0] as PromiseRejectedResult).reason
    return ok
  }
}

export interface ImageOrder {
  prompt: string
  ratio: Ratio
  count: number
  refCards: string[]
  category?: Category
  team?: TeamId
  /** Bausteine der Marke als Vorlage: ihre Bilder gehen als Referenz mit, ihre Beschreibung in den Prompt. */
  blocks?: string[]
}

/** Aufträge für die Bildgenerierung: Verlauf, Tageslimit und Ablage der Ergebnisse im Referenz-Board. */
export class Images {
  private list: ImageJob[] = []

  constructor(
    private readonly file: string,
    private readonly board: Board,
    private readonly provider: () => { id: ImageProviderId; run: Provider; model?: string } | string,
    private readonly dailyLimit: () => number,
    private readonly onChange: () => void,
    private readonly now: () => Date = () => new Date()
  ) {
    if (existsSync(file)) {
      try {
        this.list = readJson<ImageJob[]>(file, [], { valid: (v): v is ImageJob[] => Array.isArray(v) })
      } catch {
        this.list = []
      }
    }
    // Läufe, die ein Neustart unterbrochen hat, sind verloren.
    for (const j of this.list) if (j.status === 'laeuft') Object.assign(j, { status: 'fehler', error: 'Durch einen Neustart abgebrochen.' })
  }

  private save(): void {
    this.list = this.list.slice(-80)
    writeJson(this.file, this.list)
    this.onChange()
  }

  jobs(): ImageJob[] {
    return [...this.list].reverse()
  }

  /** Heute erzeugte Bilder plus die, die gerade laufen. */
  usedToday(): number {
    const day = this.now().toISOString().slice(0, 10)
    return this.list.filter((j) => j.at.slice(0, 10) === day).reduce((n, j) => n + (j.status === 'laeuft' ? j.count : j.cards.length), 0)
  }

  /** Startet einen Auftrag. Wirft bei ungültiger Eingabe oder erreichtem Limit, sonst kommt der fertige Auftrag zurück. */
  async generate(order: ImageOrder, source: string): Promise<ImageJob> {
    const prompt = order.prompt.trim().slice(0, 4000)
    if (!prompt) throw new Error('Der Prompt ist leer.')
    if (!(order.ratio in RATIOS)) throw new Error('Unbekanntes Format.')
    const count = Math.min(4, Math.max(1, Math.round(order.count) || 1))
    const limit = this.dailyLimit()
    if (this.usedToday() + count > limit) throw new Error(`Das Tageslimit von ${limit} Bildern ist erreicht. Du kannst es unter Verbindungen ändern.`)
    const p = this.provider()
    if (typeof p === 'string') throw new Error(p)
    const cardRefs = order.refCards.flatMap((id) => {
      const c = this.board.card(id)
      return c?.kind === 'image' && c.asset ? [join(this.board.assets, c.asset)] : []
    })
    const blocks = (order.blocks ?? []).map((id) => this.board.block(id)).filter((b): b is NonNullable<typeof b> => !!b)
    if (order.blocks?.length && !blocks.length) throw new Error('Der gewählte Baustein ist nicht mehr im Board.')
    const fromBlocks = blockRefs(blocks, (id) => this.board.card(id), this.board.assets)
    const refMax = refLimit(p.id, p.model)
    const wanted = [...new Set([...cardRefs, ...fromBlocks.files])]
    // Ein Weg ohne Referenzbilder: klar sagen statt still ohne sie erzeugen.
    if (wanted.length && refMax === 0) throw new Error(`${p.model && /^dall-e-3/i.test(p.model) ? `Das OpenAI-Modell ${p.model}` : 'Dieser Bildweg'} kann keine Referenzbilder verwenden. Wähle unter Verbindungen einen anderen Weg oder erzeuge ohne Vorlage.`)
    const refs = wanted.slice(0, refMax)
    const notes: string[] = []
    if (wanted.length > refs.length) notes.push(`Nur ${refs.length} von ${wanted.length} Referenzbildern gingen mit, mehr nimmt dieser Weg nicht.`)
    if (fromBlocks.skipped) notes.push(`${fromBlocks.skipped} ${fromBlocks.skipped === 1 ? 'Karte' : 'Karten'} der Bausteine ohne Bild gingen nur als Beschreibung mit.`)
    const fullPrompt = fromBlocks.prompt ? `${prompt}\n\nVorgaben der Marke:\n${fromBlocks.prompt}`.slice(0, 6000) : prompt
    const job: ImageJob = { id: `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, prompt, ratio: order.ratio, count, provider: p.id, source, status: 'laeuft', cards: [], at: this.now().toISOString(), ...(blocks.length ? { blocks: blocks.map((b) => ({ id: b.id, name: b.name })) } : {}) }
    this.list.push(job)
    this.save()
    try {
      const images = await p.run({ prompt: fullPrompt, ratio: order.ratio, count, refs })
      for (const [i, data] of images.slice(0, count).entries()) {
        const card = this.board.addImage(`bild-${job.id}-${i + 1}.${sniffImage(data) ?? 'png'}`, data, 'generiert', { title: `${prompt.slice(0, 70)}${images.length > 1 ? ` (${i + 1})` : ''}`, note: prompt, category: order.category, tags: ['generiert', order.ratio], team: order.team })
        if (card?.asset) job.cards.push({ id: card.id, asset: card.asset })
      }
      if (!job.cards.length) throw new Error('Der Dienst hat keine verwertbaren Bilddateien geliefert.')
      job.status = 'fertig'
      if (job.cards.length < count) notes.unshift(`${count - job.cards.length} von ${count} Bildern sind fehlgeschlagen.`)
      if (notes.length) job.error = notes.join(' ')
    } catch (err) {
      job.status = 'fehler'
      job.error = err instanceof Error ? err.message : String(err)
    }
    this.save()
    return job
  }
}
