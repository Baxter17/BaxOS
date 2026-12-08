import { fetchImage, type FetchLike, type Resolver } from './imports'

/** Figma-Links: design/, file/, board/ (FigJam), make/ und proto/. node-id steht als „1-2“ oder „1:2“ im Link. */
export function parseFigmaUrl(raw: string): { key: string; node?: string } | null {
  let u: URL
  try {
    u = new URL(raw)
  } catch {
    return null
  }
  if (!/(^|\.)figma\.com$/i.test(u.hostname)) return null
  const m = u.pathname.match(/^\/(?:design|file|board|proto|slides)\/([A-Za-z0-9]{10,40})(?:\/|$)/)
  if (!m) return null
  const node = u.searchParams.get('node-id')?.replace('-', ':')
  return { key: m[1], ...(node && /^\d+:\d+$/.test(node) ? { node } : {}) }
}

/** Community-Seite einer Datei (figma.com/community/file/…): die REST-API kann sie nicht lesen, nur eine Kopie in Figma. */
export function isFigmaCommunity(raw: string): boolean {
  try {
    const u = new URL(raw)
    return /(^|\.)figma\.com$/i.test(u.hostname) && /^\/community\/file\/\d+/.test(u.pathname)
  } catch {
    return false
  }
}

export const COMMUNITY_HINWEIS =
  'Das ist die Community-Seite der Datei. Die kann BaxOS nicht lesen. Öffne sie in Figma („Open in Figma“), dann liegt eine Kopie in deinen Entwürfen. Kopiere den Link dieser Kopie (figma.com/design/…) und trag ihn ein.'

export interface FigmaImage {
  name: string
  data: Buffer
  nodeId: string
}

const API = 'https://api.figma.com/v1'
const MAX_FRAMES = 6

export type FigmaGet = (path: string) => Promise<{ ok: true; json: Record<string, unknown> } | { ok: false; error: string; status?: number }>

/** Abfrage an api.figma.com mit dem Token. Gibt JSON oder einen verständlichen Fehlersatz zurück, nie eine Ausnahme. */
export function figmaApi(token: string, apiFetch?: typeof fetch): FigmaGet {
  const api = apiFetch ?? fetch
  return async (path) => {
    try {
      const res = await api(`${API}${path}`, { headers: { 'X-Figma-Token': token, Accept: 'application/json' } })
      if (res.status === 403 || res.status === 401) return { ok: false, status: res.status, error: 'Figma hat den Zugriff abgelehnt. Prüf das Token und ob du die Datei sehen darfst.' }
      if (res.status === 404) return { ok: false, status: 404, error: 'Figma kennt diese Datei oder diesen Frame nicht.' }
      if (res.status === 429) return { ok: false, status: 429, error: 'Figma bremst gerade (zu viele Abfragen). Versuch es in einer Minute noch einmal.' }
      if (!res.ok) return { ok: false, status: res.status, error: `Figma antwortet nicht wie erwartet (${res.status}).` }
      return { ok: true, json: (await res.json()) as Record<string, unknown> }
    } catch {
      return { ok: false, error: 'Figma ließ sich nicht erreichen.' }
    }
  }
}

/**
 * Holt einen Frame (node-id im Link) oder die obersten Frames der ersten Seite als PNG.
 * Der Token geht nur an api.figma.com. Das Bild selbst kommt über den sicheren Abruf (imports).
 * Gibt Bilder zurück oder einen Fehlersatz, nie eine Ausnahme.
 */
export async function exportFigma(
  link: { key: string; node?: string },
  token: string,
  deps: { fetchFn?: FetchLike; apiFetch?: typeof fetch; resolve?: Resolver } = {}
): Promise<FigmaImage[] | string> {
  const get = figmaApi(token, deps.apiFetch)
  let ids: { id: string; name: string }[]
  if (link.node) {
    const meta = await get(`/files/${link.key}/nodes?ids=${encodeURIComponent(link.node)}&depth=1`)
    if (!meta.ok) return meta.error
    const nodes = meta.json.nodes as Record<string, { document?: { name?: string } } | null> | undefined
    ids = [{ id: link.node, name: nodes?.[link.node]?.document?.name ?? 'Figma' }]
  } else {
    const file = await get(`/files/${link.key}?depth=2`)
    if (!file.ok) return file.error
    const page = ((file.json.document as { children?: { children?: { id: string; name: string; type: string }[] }[] } | undefined)?.children ?? [])[0]
    ids = (page?.children ?? []).filter((c) => /^(FRAME|COMPONENT|COMPONENT_SET|SECTION)$/.test(c.type)).slice(0, MAX_FRAMES).map((c) => ({ id: c.id, name: c.name }))
    if (!ids.length) return 'Auf der ersten Seite gibt es keine Frames. Kopiere den Link zu einem Frame (Rechtsklick, „Link zur Auswahl kopieren“).'
  }
  const img = await get(`/images/${link.key}?ids=${encodeURIComponent(ids.map((i) => i.id).join(','))}&format=png&scale=2`)
  if (!img.ok) return img.error
  const urls = (img.json.images ?? {}) as Record<string, string | null>
  const out: FigmaImage[] = []
  for (const { id, name } of ids) {
    const url = urls[id]
    if (!url) continue
    try {
      const got = await fetchImage(url, deps.fetchFn, deps.resolve)
      out.push({ name, data: got.data, nodeId: id })
    } catch {
      /* ein Frame ohne Bild lässt die anderen nicht scheitern */
    }
  }
  return out.length ? out : 'Figma lieferte kein Bild. Der Frame ist vielleicht leer oder zu groß.'
}
