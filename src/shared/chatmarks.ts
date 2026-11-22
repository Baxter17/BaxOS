/** Farben für markierte Claude-Chats. */
export const MARK_COLORS = {
  pink: { label: 'Pink', hex: '#ff4696' },
  violett: { label: 'Violett', hex: '#b38cff' },
  blau: { label: 'Blau', hex: '#7fb2ff' },
  gruen: { label: 'Grün', hex: '#8fe0b0' },
  gelb: { label: 'Gelb', hex: '#f2d27a' },
  orange: { label: 'Orange', hex: '#ffb38a' }
} as const
export type MarkColor = keyof typeof MARK_COLORS

export interface ChatMark {
  /** ID des Chats aus der Adresse claude.ai/chat/<id>. */
  id: string
  url: string
  title: string
  color: MarkColor
  at: string
}

const CHAT_URL = /^https:\/\/claude\.ai\/chat\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?:[/?#].*)?$/i

/** Liefert die Chat-ID, wenn die Adresse ein einzelner Claude-Chat ist. */
export function chatIdFromUrl(url: string): string | null {
  return CHAT_URL.exec(url.trim())?.[1].toLowerCase() ?? null
}

export const chatUrl = (id: string): string => `https://claude.ai/chat/${id}`

export const isMarkColor = (v: unknown): v is MarkColor => typeof v === 'string' && v in MARK_COLORS

/**
 * Stil für die Chat-Liste von claude.ai: markierte Chats bekommen einen farbigen Balken.
 * IDs und Farben werden geprüft, damit kein fremder Text in das Stylesheet gelangt.
 */
export function marksCss(marks: Pick<ChatMark, 'id' | 'color'>[]): string {
  return marks
    .filter((m) => /^[0-9a-f-]{36}$/.test(m.id) && isMarkColor(m.color))
    .map((m) => {
      const hex = MARK_COLORS[m.color].hex
      return `a[href$="/chat/${m.id}"]{box-shadow:inset 4px 0 0 ${hex} !important;background-color:${hex}26 !important;border-radius:6px !important}`
    })
    .join('\n')
}

/** Steht der eingebettete Tab auf einer Anmeldeseite? Dann zeigt BaxOS den Hinweis zum Weg über die E-Mail. */
export function isLoginUrl(url: string): boolean {
  try {
    const u = new URL(url)
    if (u.hostname === 'accounts.google.com') return true
    return u.hostname === 'claude.ai' && /^\/(login|magic-link|logout)(\/|$)/.test(u.pathname)
  } catch {
    return false
  }
}
