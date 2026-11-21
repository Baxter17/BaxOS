/** Kurznamen, die das Agent-SDK kennt. Dazu sind volle Kennungen wie claude-sonnet-4-5 erlaubt. */
export const MODEL_ALIASES = ['fable', 'opus', 'sonnet', 'haiku']

export function validModel(v: string): boolean {
  const s = v.trim()
  return MODEL_ALIASES.includes(s) || /^claude-[a-z0-9][a-z0-9.-]{2,60}$/.test(s)
}
