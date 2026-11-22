/*
 * „In VS Code umsetzen“: genau diese eine Funktion beauftragt die Umsetzung freigegebener
 * Canvas-Elemente. Vorerst löst sie „Umsetzen lassen“ beim Coding-Team aus (window.bax.send);
 * beim Zusammenführen ersetzt Fable den Inhalt durch die Schnittstelle des Umsetzungs-Ablaufs.
 * Gibt '' oder einen Fehlersatz zurück.
 */
export async function requestImplementation(elementIds: string[]): Promise<string> {
  const ids = [...new Set(elementIds)].slice(0, 12)
  const els = (await Promise.all(ids.map((id) => window.bax.canvasElement(id)))).filter((e): e is NonNullable<typeof e> => !!e)
  if (!els.length) return 'Keine Elemente gewählt.'
  const open = els.filter((e) => e.state !== 'freigegeben' && e.state !== 'umgesetzt')
  if (open.length) return `Erst freigeben: ${open.map((e) => e.name).join(', ')}.`
  const list = els.map((e) => `„${e.name}“ (${e.id})`).join(', ')
  const text = `Setze ${els.length === 1 ? 'das freigegebene Canvas-Element' : 'die freigegebenen Canvas-Elemente'} ${list} im Code um. Lies jedes mit canvas_get (es kann Handänderungen von Thomas enthalten) und übernimm genau diese Fassung, mit den Tokens des Design-Systems.`
  await window.bax.canvasMarkImplementing(els.map((e) => e.id), 'coding')
  await window.bax.send('coding', text)
  return ''
}
