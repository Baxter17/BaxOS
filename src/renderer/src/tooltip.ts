/** Platzierung eines Tooltips als reine Funktion: bleibt im Fenster, kippt an den Rändern. */

export interface Box {
  left: number
  top: number
  width: number
  height: number
}
export interface Size {
  width: number
  height: number
}
/** right: neben dem Auslöser, für die Symbolleiste am linken Rand. Passt er dort nicht, gilt top. */
export type Side = 'top' | 'bottom' | 'right'
export interface Placement {
  left: number
  top: number
  side: Side
}

/** Abstand zum Auslöser und Mindestabstand zum Fensterrand. */
export const TIP_GAP = 8
export const TIP_MARGIN = 8
/** Verzögerung beim Überfahren, beim Fokus erscheint der Tooltip sofort. */
export const TIP_DELAY = 400

const clamp = (v: number, lo: number, hi: number): number => (hi < lo ? lo : Math.min(Math.max(v, lo), hi))

/**
 * Bevorzugt die gewünschte Seite. Passt der Tooltip dort nicht hin, kippt er auf die andere Seite,
 * passt er auf keine, nimmt er die mit mehr Platz. Waagerecht mittig zum Auslöser, an die Fensterränder geklemmt.
 */
export function placeTip(anchor: Box, tip: Size, view: Size, prefer: Side = 'top', gap = TIP_GAP, margin = TIP_MARGIN): Placement {
  if (prefer === 'right') {
    const left = anchor.left + anchor.width + gap
    if (left + tip.width <= view.width - margin) {
      const top = clamp(anchor.top + anchor.height / 2 - tip.height / 2, margin, view.height - margin - tip.height)
      return { left: Math.round(left), top: Math.round(top), side: 'right' }
    }
    prefer = 'top'
  }
  const above = anchor.top - gap - margin
  const below = view.height - (anchor.top + anchor.height) - gap - margin
  const fits = (s: Side): boolean => tip.height <= (s === 'top' ? above : below)
  const other: Side = prefer === 'top' ? 'bottom' : 'top'
  const side: Side = fits(prefer) ? prefer : fits(other) ? other : above >= below ? 'top' : 'bottom'
  const rawTop = side === 'top' ? anchor.top - gap - tip.height : anchor.top + anchor.height + gap
  const top = clamp(rawTop, margin, view.height - margin - tip.height)
  const left = clamp(anchor.left + anchor.width / 2 - tip.width / 2, margin, view.width - margin - tip.width)
  return { left: Math.round(left), top: Math.round(top), side }
}

export interface PopPlacement {
  left: number
  top: number
  /** Höhe, die das Aufklappfeld höchstens haben darf, damit es im Fenster bleibt. */
  maxHeight: number
  side: Side
}

/**
 * Platzierung eines Aufklappfelds (Auswahlfeld, Menüknopf): bündig mit der linken Kante des Auslösers,
 * bevorzugt darunter. Passt es dort nicht, kippt es nach oben; passt es nirgends ganz, nimmt es die Seite
 * mit mehr Platz und rollt innen. Waagerecht an die Fensterränder geklemmt, mindestens so breit wie der Auslöser.
 */
export function placePop(anchor: Box, pop: Size, view: Size, gap = 4, margin = TIP_MARGIN): PopPlacement {
  const below = view.height - (anchor.top + anchor.height) - gap - margin
  const above = anchor.top - gap - margin
  const side: Side = pop.height <= below || below >= above ? 'bottom' : 'top'
  const room = Math.max(0, side === 'bottom' ? below : above)
  const h = Math.min(pop.height, room)
  const top = side === 'bottom' ? anchor.top + anchor.height + gap : anchor.top - gap - h
  const width = Math.max(pop.width, anchor.width)
  const left = clamp(anchor.left, margin, view.width - margin - width)
  return { left: Math.round(left), top: Math.round(top), maxHeight: Math.floor(room), side }
}
