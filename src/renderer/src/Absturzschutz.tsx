import { Component, type ReactNode } from 'react'

/**
 * Fängt einen Fehler beim Zeichnen ab. Ohne das räumt React die ganze Oberfläche weg und das Fenster bleibt leer.
 * Um eine Ansicht gelegt, fällt nur sie aus: Tabs, Seitenleiste und alle anderen Ansichten gehen weiter.
 */
export class Absturzschutz extends Component<{ wo: string; children: ReactNode; onWeg?: () => void }, { fehler: boolean }> {
  state = { fehler: false }

  static getDerivedStateFromError(): { fehler: boolean } {
    return { fehler: true }
  }

  componentDidCatch(err: unknown): void {
    void window.bax.uiFehler(this.props.wo, err instanceof Error ? (err.stack ?? err.message) : String(err))
  }

  /** Andere Ansicht geöffnet: die hat den Fehler nicht. */
  componentDidUpdate(vorher: { wo: string }): void {
    if (this.state.fehler && vorher.wo !== this.props.wo) this.setState({ fehler: false })
  }

  render(): ReactNode {
    if (!this.state.fehler) return this.props.children
    const { onWeg } = this.props
    return (
      <div className="absturz-platz">
        <div className="panel absturz" role="alert">
          <p>Diese Ansicht hat einen Fehler. Deine Aufgaben laufen weiter.</p>
          <div className="change-actions">
            <button type="button" className="btn primary" onClick={() => (onWeg ? this.setState({ fehler: false }) : location.reload())}>
              {onWeg ? 'Erneut versuchen' : 'Neu laden'}
            </button>
            {onWeg && (
              <button type="button" className="btn" onClick={onWeg}>
                Zur Übersicht
              </button>
            )}
          </div>
        </div>
      </div>
    )
  }
}
