/*
 * Nachrichten aus einem spielbaren Rahmen (bax-canvas://play/). Der Inhalt dort ist fremder Code:
 * angenommen werden nur diese festen Formen, alles andere wird ignoriert.
 */

export type PlayMessage = { type: 'bx-play'; ev: 'ready'; w: number; h: number } | { type: 'bx-play'; ev: 'error'; n: number }

const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)

export function parsePlayMessage(data: unknown): PlayMessage | null {
  if (!data || typeof data !== 'object') return null
  const m = data as Record<string, unknown>
  if (m.type !== 'bx-play') return null
  if (m.ev === 'ready' && num(m.w) && num(m.h)) return { type: 'bx-play', ev: 'ready', w: Math.max(0, Math.min(20000, Math.round(m.w))), h: Math.max(0, Math.min(20000, Math.round(m.h))) }
  if (m.ev === 'error' && num(m.n)) return { type: 'bx-play', ev: 'error', n: Math.max(0, Math.min(100000, Math.round(m.n))) }
  return null
}

/** Adresse eines Pakets; nur gültige Kennungen. */
export const playSrc = (id: string): string | null => (/^[a-f0-9]{64}$/.test(id) ? `bax-canvas://play/${id}` : null)
