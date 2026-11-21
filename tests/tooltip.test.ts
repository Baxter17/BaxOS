import { describe, expect, it } from 'vitest'
import { placeTip, TIP_GAP, TIP_MARGIN } from '../src/renderer/src/tooltip'

const view = { width: 900, height: 600 }
const tip = { width: 200, height: 40 }
const at = (left: number, top: number, width = 20, height = 20) => ({ left, top, width, height })

describe('Tooltip-Platzierung', () => {
  it('steht mittig über dem Auslöser, wenn oben Platz ist', () => {
    const p = placeTip(at(400, 300), tip, view)
    expect(p.side).toBe('top')
    expect(p.top).toBe(300 - TIP_GAP - 40)
    expect(p.left).toBe(410 - 100)
  })

  it('kippt nach unten, wenn oben kein Platz ist', () => {
    const p = placeTip(at(400, 20), tip, view)
    expect(p.side).toBe('bottom')
    expect(p.top).toBe(40 + TIP_GAP)
  })

  it('kippt nach oben, wenn unten gewünscht, aber kein Platz ist', () => {
    const p = placeTip(at(400, 560), tip, view, 'bottom')
    expect(p.side).toBe('top')
    expect(p.top + tip.height).toBeLessThanOrEqual(560 - TIP_GAP)
  })

  it('bleibt am linken und rechten Rand im Fenster', () => {
    expect(placeTip(at(0, 300), tip, view).left).toBe(TIP_MARGIN)
    const right = placeTip(at(890, 300, 10), tip, view)
    expect(right.left + tip.width).toBe(view.width - TIP_MARGIN)
  })

  it('nimmt bei zu wenig Platz die größere Seite und bleibt trotzdem im Fenster', () => {
    const tall = { width: 200, height: 400 }
    const p = placeTip(at(400, 200, 20, 20), tall, view)
    expect(p.side).toBe('bottom')
    expect(p.top).toBeGreaterThanOrEqual(TIP_MARGIN)
    expect(p.top + tall.height).toBeLessThanOrEqual(view.height - TIP_MARGIN)
  })

  it('klebt bei einem Tooltip breiter als das Fenster am linken Rand', () => {
    const p = placeTip(at(400, 300), { width: 1000, height: 40 }, view)
    expect(p.left).toBe(TIP_MARGIN)
  })

  it('liefert ganze Pixel', () => {
    const p = placeTip({ left: 100.4, top: 300.7, width: 33.3, height: 20.2 }, { width: 101.1, height: 37.7 }, view)
    expect(Number.isInteger(p.left)).toBe(true)
    expect(Number.isInteger(p.top)).toBe(true)
  })
})
