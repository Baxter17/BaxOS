import { useCallback, useEffect, useState } from 'react'
import { RefreshCw, TriangleAlert } from 'lucide-react'
import type { ProjektWissen } from '../../shared/projektwissenTypes'
import { InfoTip, niceDate, Switch } from './ui'
import './projektwissen.css'

/*
 * PROJEKTWISSEN: Block beim Projekt unter Verbindungen. Was das Team vom Projekt lädt (Zählung aus dem letzten Start)
 * und die Einwilligung „Projekt-Hooks ausführen“. Wird in Connections.tsx in ProjectRow eingehängt.
 */

const n = (k: number, one: string, many: string): string => `${k} ${k === 1 ? one : many}`

export function ProjektWissenFeld({ projectId }: { projectId: string }): React.JSX.Element | null {
  const [w, setW] = useState<ProjektWissen | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const load = useCallback(() => void window.bax.projektWissen().then((all) => setW(all.find((x) => x.projectId === projectId) ?? null)), [projectId])
  useEffect(() => {
    load()
    return window.bax.onProjektWissenChanged(load)
  }, [load])
  if (!w) return null

  const pruefen = (): void => {
    setBusy(true)
    setError('')
    void window.bax
      .projektPruefen(projectId)
      .then(setError)
      .finally(() => setBusy(false))
  }
  const p = w.probe
  const geladen = p ? [n(p.skills, 'Skill', 'Skills'), n(p.agents, 'Agent', 'Agenten'), n(p.commands, 'Befehl', 'Befehle'), n(w.rules, 'Regel', 'Regeln')] : null
  const imOrdner = [n(w.skills.length, 'Skill', 'Skills'), n(w.agents.length, 'Agent', 'Agenten'), n(w.commands.length, 'Befehl', 'Befehle'), n(w.rules, 'Regel', 'Regeln')]
  const dateien = [w.claudeMd && 'CLAUDE.md', w.agentsMd && 'AGENTS.md'].filter(Boolean).join(' und ')
  return (
    <div className="pw-block" role="group" aria-label={`Projektwissen von ${w.name}`}>
      <div className="secret top">
        <span className="field-label with-tip">
          Projektwissen
          <InfoTip label="Hinweis zum Projektwissen" text="Das Team arbeitet im Projekt wie Claude Code: CLAUDE.md, AGENTS.md, die Regeln unter .claude/rules (je nach Datei), dazu Skills, Agenten und Befehle aus .claude. BaxOS liest diese Dateien nur. Freigaben laufen weiter über den Master." />
        </span>
        <div className="pw-main">
          <p className="pw-line">
            {geladen ? (
              <>
                <span>Geladen: </span>
                <span className="num">{geladen.join(' · ')}</span>
              </>
            ) : (
              <>
                <span>Im Ordner: </span>
                <span className="num">{imOrdner.join(' · ')}</span>
              </>
            )}
          </p>
          <p className="pw-meta muted">
            {p ? `Stand ${niceDate(p.at, true)}, ${p.quelle === 'lauf' ? 'beim letzten Lauf' : 'geprüft'}` : 'Noch nicht geprüft'}
            {dateien ? ` · ${dateien}` : ' · keine CLAUDE.md'}
            {w.mcpIgnored.length > 0 && ` · .mcp.json (${w.mcpIgnored.join(', ')}) bleibt aus`}
          </p>
          {error && (
            <p className="error-text" role="alert">
              {error}
            </p>
          )}
        </div>
        <button className="btn ghost compact" disabled={busy} onClick={pruefen}>
          <RefreshCw size={16} strokeWidth={1.5} aria-hidden="true" />
          {busy ? 'Prüft' : 'Prüfen'}
        </button>
      </div>
      <div className="secret top">
        <span className="field-label">Projekt-Hooks</span>
        <div className="pw-main">
          <Switch checked={w.hooksOn} onChange={(v) => void window.bax.projektHooks(projectId, v)}>
            Projekt-Hooks ausführen
          </Switch>
          <p className="pw-warn">
            <TriangleAlert size={16} strokeWidth={1.5} aria-hidden="true" />
            <span>
              {w.hooks.length ? `Das Projekt hat Hooks (${w.hooks.join(', ')}). ` : 'Das Projekt hat gerade keine Hooks. '}
              Hooks starten Programme aus dem Projekt ohne Freigabe durch BaxOS. Schalte das nur für Projekte ein, denen du vertraust.
            </span>
          </p>
        </div>
      </div>
    </div>
  )
}
