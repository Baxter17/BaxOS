import { useLayoutEffect, useRef, type RefObject } from 'react'
import { flushSync } from 'react-dom'

/*
 * Bewegung in BaxOS (0.71). Drei Werkzeuge, alle schalten sich bei „Weniger Bewegung“ ab:
 * - viewTransition: Ansichtswechsel. Die alte Ansicht blendet aus, die neue ein, gleiche Namen
 *   (view-transition-name, etwa die Teamkachel) wandern von alter zu neuer Stelle.
 * - useExit: Schließen. Beim Aushängen bleibt ein stummes Abbild kurz stehen und blendet aus. Das deckt
 *   jeden Schließweg ab (Knopf, Esc, Hintergrund, Abbrechen), ohne dass jede Stelle etwas tun muss.
 * - Ausklapper animieren rein in CSS (Höhe über interpolate-size), siehe bewegung.css.
 */

export const reducedMotion = (): boolean => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches

/** Zustand ändern als Ansichtswechsel. Ohne Unterstützung oder bei weniger Bewegung sofort. */
export function viewTransition(update: () => void): void {
  type VT = { ready: Promise<void>; finished: Promise<void>; updateCallbackDone: Promise<void> }
  const doc = document as Document & { startViewTransition?: (cb: () => void) => VT }
  if (!doc.startViewTransition || reducedMotion() || document.visibilityState !== 'visible') {
    update()
    return
  }
  const vt = doc.startViewTransition(() => flushSync(update))
  // Ein schneller zweiter Wechsel überspringt den ersten; das ist gewollt und kein Fehler.
  const quiet = (): void => undefined
  vt.ready.catch(quiet)
  vt.finished.catch(quiet)
  vt.updateCallbackDone.catch(quiet)
}

/** Längste Ausblendzeit; danach wird das Abbild in jedem Fall entfernt. */
const GHOST_MAX = 400

/** Schon ausgeblendete Wurzeln dieses Takts (Menü und seine Hülle melden sich beide). */
const ghosted = new WeakSet<Node>()

/**
 * Lässt ein Abbild von el an derselben Stelle ausblenden (Klasse „leaving“, Animation in bewegung.css).
 * Wird el mit einer schlanken Hülle ausgehängt (etwa .pop um ein Menü), blendet die Hülle aus. Eine Hülle
 * zählt nur, wenn sie genau ein Kind hat; so blendet nie eine ganze Seite aus.
 * Mit Video oder Zeichenfläche nicht: Ein Abbild davon wäre leer und würde kurz aufblitzen.
 */
export function ghostOut(el: HTMLElement | null): void {
  if (!el || !el.isConnected || reducedMotion()) return
  // Vorfahren mit ihrem Platz merken, solange alles noch im Dokument hängt.
  const chain: { node: HTMLElement; parent: Node; next: Node | null }[] = []
  for (let n: HTMLElement | null = el; n && n.parentNode; n = n.parentElement) {
    chain.push({ node: n, parent: n.parentNode, next: n.nextSibling })
    if (n.parentNode === document.body || n.parentElement?.childElementCount !== 1) break
  }
  // Erst nach dem Aushängen: Bleibt el im Dokument (React StrictMode spielt Effekte doppelt), kein Abbild.
  queueMicrotask(() => {
    if (el.isConnected) return
    const top = chain.find((c) => c.parent.isConnected)
    if (!top || ghosted.has(top.node) || top.node.querySelector('video, canvas')) return
    ghosted.add(top.node)
    const ghost = top.node.cloneNode(true) as HTMLElement
    for (const n of [ghost, ...ghost.querySelectorAll<HTMLElement>('[id]')]) n.removeAttribute('id')
    ghost.setAttribute('aria-hidden', 'true')
    ghost.inert = true
    ghost.classList.add('leaving')
    ghost.style.viewTransitionName = 'none'
    top.parent.insertBefore(ghost, top.next && top.next.parentNode === top.parent ? top.next : null)
    let done = false
    const remove = (): void => {
      if (done) return
      done = true
      ghost.remove()
    }
    ghost.addEventListener('animationend', (e) => e.target === ghost && remove())
    window.setTimeout(remove, GHOST_MAX)
  })
}

/** Ref für ein Element, das beim Schließen ausblenden soll. */
export function useExit<T extends HTMLElement>(): RefObject<T | null> {
  const ref = useRef<T | null>(null)
  useLayoutEffect(() => {
    const el = ref.current
    return () => ghostOut(el)
  }, [])
  return ref
}

/** Wie useExit, für ein vorhandenes Ref. active: nur solange das Element offen ist (bedingt gezeigte Popups). */
export function useExitOf(ref: RefObject<HTMLElement | null>, active = true): void {
  useLayoutEffect(() => {
    if (!active) return
    const el = ref.current
    return () => ghostOut(el)
  }, [ref, active])
}
