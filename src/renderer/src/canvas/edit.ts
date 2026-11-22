/*
 * Änderungen von Hand an einem Teil eines Canvas-Elements. Der Teil wird über seinen Pfad gefunden
 * (Kindindizes ab der Wurzel, wie der Rahmen sie meldet). Geparst wird in einem leeren Dokument
 * (DOMParser), dort läuft nichts. Gesäubert wird danach im Main-Prozess beim Speichern.
 */

const parse = (html: string): HTMLElement => {
  const doc = new DOMParser().parseFromString(`<!doctype html><body><div id="bx-root">${html}</div></body>`, 'text/html')
  return doc.getElementById('bx-root') as HTMLElement
}

const walk = (root: HTMLElement, path: number[]): HTMLElement | null => {
  let el: Element | null = root
  for (const i of path) {
    el = el?.children[i] ?? null
    if (!el) return null
  }
  return el as HTMLElement
}

export interface PartPatch {
  text?: string
  /** CSS-Eigenschaft → Wert, null entfernt sie. */
  style?: Record<string, string | null>
}

/** Ändert Text und Inline-Stil eines Teils. Gibt das neue HTML zurück oder null, wenn der Teil fehlt. */
export function editPart(html: string, path: number[], patch: PartPatch): string | null {
  const root = parse(html)
  const el = walk(root, path)
  if (!el) return null
  if (patch.text !== undefined && el.childElementCount === 0) el.textContent = patch.text
  for (const [prop, value] of Object.entries(patch.style ?? {})) {
    if (value === null || value === '') el.style.removeProperty(prop)
    else el.style.setProperty(prop, value)
  }
  return root.innerHTML
}

/** Inline-Stil eines Teils (so, wie er im HTML steht). */
export function partStyle(html: string, path: number[]): Record<string, string> {
  const el = walk(parse(html), path)
  if (!el) return {}
  const out: Record<string, string> = {}
  for (let i = 0; i < el.style.length; i++) {
    const k = el.style.item(i)
    out[k] = el.style.getPropertyValue(k)
  }
  return out
}

/** Name eines Teils für die Anzeige: Tag, Klasse, kurzer Text. */
export function partLabel(html: string, path: number[]): string {
  const el = walk(parse(html), path)
  if (!el) return 'Teil'
  const cls = el.classList[0] ? `.${el.classList[0]}` : ''
  const text = el.childElementCount === 0 ? (el.textContent ?? '').trim().slice(0, 24) : ''
  return `${el.tagName.toLowerCase()}${cls}${text ? ` „${text}“` : ''}`
}

/** Vorlagen für neue Elemente, mit Tokens und Rückfallwerten. */
export const TEMPLATES: { id: string; label: string; w: number; h: number; html: string; css: string }[] = [
  {
    id: 'knopf',
    label: 'Knopf',
    w: 200,
    h: 64,
    html: '<div class="wrap"><button class="btn">Speichern</button></div>',
    css: '.wrap{display:flex;align-items:center;justify-content:center;height:100%}\n.btn{background:var(--primary,#1e5eff);color:var(--on-primary,#fff);border:0;border-radius:var(--radius-m,8px);padding:var(--space-2,8px) var(--space-4,16px);font:500 15px/1.2 system-ui,sans-serif}'
  },
  {
    id: 'karte',
    label: 'Karte',
    w: 320,
    h: 180,
    html: '<div class="card"><p class="label">Kaltmiete</p><p class="value">850 €</p><p class="hint">fällig am 3. Dezember</p></div>',
    css: '.card{box-sizing:border-box;height:100%;background:var(--surface,#fff);border-radius:var(--radius-l,12px);padding:var(--space-4,16px);font-family:system-ui,sans-serif}\n.label{margin:0;color:var(--text-muted,#6b7280);font-size:13px}\n.value{margin:var(--space-2,8px) 0;font-size:28px;font-weight:600;color:var(--text-main,#111827)}\n.hint{margin:0;color:var(--text-muted,#6b7280);font-size:13px}'
  },
  {
    id: 'formular',
    label: 'Formular',
    w: 360,
    h: 260,
    html: '<form class="f"><label>Name<input placeholder="Erika Muster"></label><label>Kaltmiete<input placeholder="850"></label><button class="btn">Mieter anlegen</button></form>',
    css: '.f{box-sizing:border-box;height:100%;display:flex;flex-direction:column;gap:var(--space-3,12px);padding:var(--space-4,16px);background:var(--surface,#fff);border-radius:var(--radius-l,12px);font-family:system-ui,sans-serif}\nlabel{display:flex;flex-direction:column;gap:4px;font-size:13px;color:var(--text-muted,#6b7280)}\ninput{border:1px solid #d1d5db;border-radius:var(--radius-m,8px);padding:var(--space-2,8px);font-size:15px}\n.btn{margin-top:auto;background:var(--primary,#1e5eff);color:#fff;border:0;border-radius:var(--radius-m,8px);padding:var(--space-2,8px);font-size:15px}'
  },
  {
    id: 'liste',
    label: 'Liste',
    w: 360,
    h: 220,
    html: '<ul class="l"><li><span>Wohnung 1</span><b>bezahlt</b></li><li><span>Wohnung 2</span><b>offen</b></li><li><span>Wohnung 3</span><b>bezahlt</b></li></ul>',
    css: '.l{box-sizing:border-box;height:100%;margin:0;padding:var(--space-2,8px);list-style:none;background:var(--surface,#fff);border-radius:var(--radius-l,12px);font-family:system-ui,sans-serif}\nli{display:flex;justify-content:space-between;padding:var(--space-3,12px);border-bottom:1px solid #eef0f3;font-size:15px}\nb{font-weight:500;color:var(--primary,#1e5eff)}'
  },
  {
    id: 'bildschirm',
    label: 'Bildschirm',
    w: 390,
    h: 700,
    html: '<div class="s"><header>Übersicht</header><main><div class="k">Einnahmen<b>2.550 €</b></div><div class="k">Offen<b>850 €</b></div></main><nav><span>Start</span><span>Mieter</span><span>Mehr</span></nav></div>',
    css: '.s{display:flex;flex-direction:column;height:100%;background:var(--background,#f5f6f8);font-family:system-ui,sans-serif}\nheader{padding:var(--space-4,16px);font-size:22px;font-weight:600}\nmain{flex:1;display:flex;flex-direction:column;gap:var(--space-3,12px);padding:0 var(--space-4,16px)}\n.k{display:flex;justify-content:space-between;background:var(--surface,#fff);border-radius:var(--radius-l,12px);padding:var(--space-4,16px)}\nnav{display:flex;justify-content:space-around;padding:var(--space-3,12px);background:var(--surface,#fff)}'
  },
  { id: 'leer', label: 'Leer', w: 320, h: 200, html: '<div class="x">Neues Element</div>', css: '.x{padding:16px;font-family:system-ui,sans-serif}' }
]
