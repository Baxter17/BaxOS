/*
 * „In VS Code umsetzen“: genau diese eine Funktion beauftragt die Umsetzung freigegebener
 * Canvas-Elemente: Sie öffnet das Fenster des Umsetzungs-Ablaufs (eigener Chat, Projektprüfung,
 * Push und Zusammenführen nach Einwilligung).
 * Gibt '' oder einen Fehlersatz zurück.
 */
export async function requestImplementation(elementIds: string[]): Promise<string> {
  const ids = [...new Set(elementIds)].slice(0, 12)
  const els = (await Promise.all(ids.map((id) => window.bax.canvasElement(id)))).filter((e): e is NonNullable<typeof e> => !!e)
  if (!els.length) return 'Keine Elemente gewählt.'
  const open = els.filter((e) => e.state !== 'freigegeben' && e.state !== 'umgesetzt')
  if (open.length) return `Erst freigeben: ${open.map((e) => e.name).join(', ')}.`
  // Projekt, Einwilligung und Start übernimmt das Fenster der Umsetzung (ImplementDialog in App.tsx).
  window.dispatchEvent(new CustomEvent('bax-umsetzen', { detail: els.map((e) => e.id) }))
  return ''
}
