/*
 * Nachrichten zwischen dem abgeschotteten Rahmen eines Canvas-Elements und dem Fenster.
 * Das Fenster nimmt nur Nachrichten an, deren Quelle der eigene Rahmen ist und deren Form hier passt.
 */

export interface PickInfo {
  tag: string
  text: string
  hasChildren: boolean
  styles: Record<string, string>
}

export type FrameMessage =
  | { type: 'bx-ready' }
  | { type: 'bx-rendered'; w: number; h: number }
  | { type: 'bx-pick'; path: number[] | null; info?: PickInfo; silent?: boolean }
  | { type: 'bx-point'; x: number; y: number }
  | { type: 'bx-csp'; count: number; directive: string }
  | { type: 'bx-escape' }
  | { type: 'bx-undo'; redo: boolean }

const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
const STYLE_KEYS = ['color', 'background-color', 'border-radius', 'padding', 'font-size', 'font-weight', 'font-family']

/** Prüft eine Nachricht aus dem Rahmen. Unbekanntes oder Fremdes ergibt null. */
export function parseFrameMessage(data: unknown): FrameMessage | null {
  if (!data || typeof data !== 'object') return null
  const m = data as Record<string, unknown>
  switch (m.type) {
    case 'bx-ready':
    case 'bx-escape':
      return { type: m.type }
    case 'bx-undo':
      return { type: 'bx-undo', redo: m.redo === true }
    case 'bx-rendered':
      return num(m.w) && num(m.h) ? { type: 'bx-rendered', w: m.w, h: m.h } : null
    case 'bx-point':
      return num(m.x) && num(m.y) ? { type: 'bx-point', x: Math.max(0, Math.min(1, m.x)), y: Math.max(0, Math.min(1, m.y)) } : null
    case 'bx-csp':
      return num(m.count) ? { type: 'bx-csp', count: m.count, directive: typeof m.directive === 'string' ? m.directive.slice(0, 40) : '' } : null
    case 'bx-pick': {
      if (m.path === null) return { type: 'bx-pick', path: null }
      if (!Array.isArray(m.path) || m.path.length > 64 || !m.path.every((i) => Number.isInteger(i) && i >= 0 && i < 10000)) return null
      const raw = m.info as Record<string, unknown> | undefined
      const st = (raw?.styles ?? {}) as Record<string, unknown>
      const info: PickInfo | undefined = raw
        ? {
            tag: typeof raw.tag === 'string' ? raw.tag.slice(0, 20) : 'div',
            text: typeof raw.text === 'string' ? raw.text.slice(0, 400) : '',
            hasChildren: raw.hasChildren === true,
            styles: Object.fromEntries(STYLE_KEYS.map((k) => [k, typeof st[k] === 'string' ? (st[k] as string).slice(0, 120) : '']))
          }
        : undefined
      return { type: 'bx-pick', path: m.path as number[], ...(info ? { info } : {}), ...(m.silent === true ? { silent: true } : {}) }
    }
    default:
      return null
  }
}
