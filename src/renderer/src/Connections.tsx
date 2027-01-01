import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { type LucideIcon } from 'lucide-react'
import { IMAGE_PROVIDERS, TEAMS, type AccountInfo, type CalendarStatus, type ConnectorInfo, type ImageProviderId, type ImageStatus, type ProjectInfo, type TeamId } from '../../shared/types'
import type { CodingSkillsStand, HealthReport, RoleModels, VoiceRoute, VoiceStatus, VideoStatus } from '../../shared/uiTypes'
import type { UpdateInfo } from '../../shared/updateTypes'
import { META_RECHTE, META_RECHTE_IG, type MetaStatus } from '../../shared/meta' // META: Instagram
import { UP_NAME, UP_PLATTFORMEN, UP_TARIF_HINWEIS, istFreiTarif, type UpStatus } from '../../shared/uploadPost' // POSTING-DIENST
import { checkNow } from './UpdateButton'
import { CONNECTOR_HINT, CONNECTOR_WARN, MODEL_ALIASES, validModel } from './labels'
import { Disclosure, InfoTip, PageHeader, Select, Switch, Tip } from './ui'
import { ImplementSettings } from './ImplementSettings'
import { ProjektWissenFeld } from './ProjektWissen' // PROJEKTWISSEN
import { CloudRow } from './Cloud' // Cloud-Eingang
// REMOTE: Cloud-Server
import { CloudServerRow } from './Remote'
import { IconChevronDown, IconDocSettings, IconFolderOpen, IconPeople, IconPhone, IconPlug, IconSliders, IconWrench } from './icons'

/**
 * Einstellungen (0.30): eine Seite mit linker Unternavigation. Jede Zeile bleibt die bewährte Komponente von
 * „Verbindungen“, nur die Ordnung ist neu. Sprünge von außen (focus) nennen entweder einen Bereich oder eine Zeile.
 */
export type SettingsSection = 'allgemein' | 'teams' | 'verbindungen' | 'handy' | 'erweitert'

export const SECTIONS: { id: SettingsSection; label: string; icon: LucideIcon; intro: string }[] = [
  { id: 'allgemein', label: 'Allgemein', icon: IconSliders, intro: 'Wie BaxOS mit dir arbeitet: Freigaben, Diktat und Updates.' },
  { id: 'teams', label: 'Teams und Modelle', icon: IconPeople, intro: 'Welches Claude-Modell in den Teams plant, ausführt, prüft und kritisiert.' },
  { id: 'verbindungen', label: 'Konten und Verbindungen', icon: IconPlug, intro: 'Anmeldungen und Dienste, mit denen die Teams arbeiten.' },
  { id: 'handy', label: 'Handy und Cloud', icon: IconPhone, intro: 'BaxOS von unterwegs erreichen und Aufgaben auf deinem Server laufen lassen.' },
  { id: 'erweitert', label: 'Erweitert', icon: IconWrench, intro: 'Browser, weitere Dienste und die Dateien von BaxOS.' }
]

/** Bereich jeder bekannten Zeile. Alles andere (weitere Dienste) steht unter „Erweitert“. */
const ROW_SECTION: Record<string, SettingsSection> = {
  automatik: 'allgemein',
  'token-schwelle': 'allgemein',
  pruefung: 'allgemein',
  diktat: 'allgemein',
  updates: 'allgemein',
  modelle: 'teams',
  claude: 'verbindungen',
  github: 'verbindungen',
  kalender: 'verbindungen',
  figma: 'verbindungen',
  video: 'verbindungen',
  instagram: 'verbindungen',
  bilder: 'verbindungen',
  programme: 'verbindungen',
  cloud: 'handy',
  'cloud-server': 'handy'
}

/** Bereich zu einem Sprungziel: ein Bereich selbst oder der Bereich einer Zeile. */
export const sectionOf = (id: string | undefined): SettingsSection => (!id ? 'allgemein' : SECTIONS.some((x) => x.id === id) ? (id as SettingsSection) : (ROW_SECTION[id] ?? 'erweitert'))

/** Ein Satz je Einstellung: was sie bewirkt. Einzelheiten stehen im Hinweis daneben. */
const DESC: Record<string, string> = {
  automatik: 'Tests, Analysen und Installationen gibt BaxOS selbst frei. Alles andere fragt einmal pro Anfrage.',
  'token-schwelle': 'Gilt je Aufgabe, ohne zwischengespeicherte Token.',
  pruefung: 'Aus: Das Ergebnis kommt direkt. An: Prüfung und Kritik mit Nachbesserung, kostet mehr.',
  diktat: 'Wandelt Gesprochenes im Eingabefeld in Text um, wenn du auf das Mikrofon klickst.',
  updates: 'Neue Fassungen von BaxOS laden ohne Installer. Danach reicht ein Neustart.',
  modelle: 'Legt fest, welches Modell plant, ausführt, prüft und kritisiert. Die Voreinstellung passt fast immer.',
  claude: 'Alle Teams arbeiten mit deiner Anmeldung bei Claude. Ohne sie startet keine Aufgabe.',
  github: 'Repos und Ordner, in denen das Coding-Team arbeitet, pusht und Pull Requests anlegt.',
  kalender: 'Zeigt deine Termine in BaxOS. Mit Google-Anmeldung kann die Assistenz sie auch pflegen.',
  figma: 'Holt Frames aus Figma-Links und Bauteile aus deinen Kit-Dateien.',
  video: 'Rendert Videos aus den Drehbüchern des Content-Teams, mit Erzähler von ElevenLabs.',
  instagram: 'Postet fertige Videos als Reel auf Instagram, sofort oder zu einer geplanten Zeit.',
  'upload-post': 'Postet fertige Videos auf TikTok, Instagram, YouTube und Facebook. Geplante Posts gehen auch raus, wenn dein Rechner aus ist.',
  bilder: 'Legt fest, womit Bilder entstehen und wie viele es am Tag höchstens werden.',
  programme: 'Prüft, ob Git und die übrigen Werkzeuge der Teams auf diesem Rechner bereitliegen.',
  cloud: 'Schickt Bilder und Links vom Handy ins Board und zeigt das Board unterwegs.',
  'cloud-server': 'Lässt Coding-Aufgaben auf deinem eigenen Server weiterlaufen, auch wenn der PC aus ist.',
  chrome: 'Die Teams nutzen deinen Chrome mit deinen Anmeldungen, etwa für Recherche oder Formulare.',
  konten: 'Konten wie Instagram oder YouTube, die die Teams über Chrome bedienen dürfen.',
  dateien: 'Öffnet die Ordner, in denen BaxOS dein Gedächtnis und seine Einstellungen ablegt.'
}
const descOf = (id: string): string | undefined => DESC[id] ?? CONNECTOR_HINT[id]?.split(/(?<=\.)\s/)[0]

/** Zeile, die aufgeklappt werden soll: aus einem anderen Bereich angesprungen oder innerhalb der Seite. */
const FocusCtx = createContext<{ id: string; at: number } | undefined>(undefined)

/**
 * Eine Einstellung als Zeile: Name, ein Satz, was sie bewirkt, Zustand und die eine Aktion. Einzelheiten erst beim
 * Aufklappen. status bleibt auch eingeklappt sichtbar: Fehler, laufende Vorgänge, Warnungen. Ohne Inhalt kein Pfeil.
 */
function ConnRow({ id, title, tip, state, action, status, children, desc, defaultOpen = false }: { id: string; title: string; tip?: ReactNode; state?: ReactNode; action?: ReactNode; status?: ReactNode; children?: ReactNode; desc?: string; defaultOpen?: boolean }): React.JSX.Element {
  const focus = useContext(FocusCtx)
  const [open, setOpen] = useState(defaultOpen)
  useEffect(() => {
    if (focus?.id === id) setOpen(true)
  }, [focus, id])
  const text = desc ?? descOf(id)
  const hasBody = children !== undefined && children !== null && children !== false
  return (
    <section className={hasBody ? 'conn-row' : 'conn-row flat'} id={`conn-${id}`} aria-labelledby={`conn-${id}-title`}>
      <div className="conn-line">
        <div className="conn-head">
          <h3 className="conn-name" id={`conn-${id}-title`}>
            {hasBody ? (
              <button type="button" className="conn-toggle" aria-expanded={open} aria-controls={`conn-${id}-body`} aria-describedby={text ? `conn-${id}-desc` : undefined} onClick={() => setOpen((o) => !o)}>
                <IconChevronDown size={16} strokeWidth={1.5} aria-hidden="true" />
                <span className="ellipsis">{title}</span>
              </button>
            ) : (
              <span className="conn-plain ellipsis">{title}</span>
            )}
            {tip && <InfoTip text={tip} label={`Hinweis zu ${title}`} />}
          </h3>
          {text && (
            <p className="conn-desc" id={`conn-${id}-desc`}>
              {text}
            </p>
          )}
        </div>
        {state}
        {action}
      </div>
      {status && <div className="conn-status">{status}</div>}
      {hasBody && (
        <div className="conn-body" id={`conn-${id}-body`} hidden={!open}>
          {children}
        </div>
      )}
    </section>
  )
}

/** Anleitung zur Claude-Anmeldung in zwei Schritten. */
export const LOGIN_STEPS: [string, string][] = [
  ['Im Terminal anmelden', 'Im Programm Terminal „claude auth login“ eingeben und Enter drücken. Die Anmeldung öffnet sich im Browser.'],
  ['Zurück in BaxOS prüfen', 'Im Browser mit deinem Claude-Konto anmelden, dann hier „Erneut prüfen“. Ohne Neustart.']
]

/** Bereit-Zustand je Zeile für den Stand im Kopf eines Bereichs. */
interface Readiness {
  id: string
  section: SettingsSection
  ready: boolean
}

export function Connections({ focus }: { focus?: { id: string; at: number } }): React.JSX.Element {
  const [list, setList] = useState<ConnectorInfo[] | null>(null)
  const [img, setImg] = useState<ImageStatus | null>(null)
  const [accounts, setAccounts] = useState<AccountInfo[] | null>(null)
  const [projects, setProjects] = useState<ProjectInfo[] | null>(null)
  const [health, setHealth] = useState<HealthReport | null>(null)
  const [checking, setChecking] = useState(false)
  const [voice, setVoice] = useState<VoiceStatus | null>(null)
  const [cal, setCal] = useState<CalendarStatus | null>(null)
  const [opened, setOpened] = useState(focus)
  const [section, setSection] = useState<SettingsSection>(() => sectionOf(focus?.id))
  useEffect(() => {
    setOpened(focus)
    if (focus) setSection(sectionOf(focus.id))
  }, [focus])
  const page = useRef<HTMLDivElement>(null)
  const load = useCallback(() => {
    void window.bax.connectors().then(setList)
    void window.bax.imageStatus().then(setImg)
    void window.bax.accounts().then(setAccounts)
    void window.bax.voiceStatus().then(setVoice)
    void window.bax.calendarStatus().then(setCal)
  }, [])
  const loadProjects = useCallback(() => void window.bax.projects().then(setProjects), [])
  const recheck = useCallback(() => {
    setChecking(true)
    void window.bax
      .health()
      .then(setHealth)
      .finally(() => setChecking(false))
  }, [])
  const githubToken = !!list?.find((c) => c.id === 'github')?.secrets.find((x) => x.name === 'GITHUB_TOKEN')?.set
  useEffect(() => {
    load()
    loadProjects()
    recheck()
    const off = [window.bax.onImagesChanged(load), window.bax.onCalendarChanged(load)]
    return () => off.forEach((f) => f())
  }, [load, loadProjects, recheck])
  // Zur angesprungenen Zeile rollen, sobald ihr Bereich steht. Ein Bereich als Ziel beginnt oben.
  const handled = useRef(0)
  useEffect(() => {
    if (!focus || handled.current === focus.at || sectionOf(focus.id) !== section) return
    handled.current = focus.at
    const t = setTimeout(() => {
      const row = page.current?.querySelector(`#conn-${CSS.escape(focus.id)}`)
      if (row) row.scrollIntoView({ block: 'start', behavior: 'smooth' })
      else page.current?.scrollTo({ top: 0 })
    }, 80)
    return () => clearTimeout(t)
  }, [focus, section])

  const claude = health?.items.find((i) => i.id === 'claude')
  const git = health?.items.find((i) => i.id === 'git')
  const chrome = list?.find((c) => c.id === 'chrome')
  const ghIssues = list?.find((c) => c.id === 'github')
  const others = list?.filter((c) => c.id !== 'chrome' && c.id !== 'github') ?? []
  const imgReady = !!img && (img.provider === 'chatgpt' ? img.codexInstalled : img.provider === 'openai' ? img.openaiKey : img.provider === 'gemini' ? img.geminiKey : !img.browser[img.provider])
  const claudeReady = claude?.state === 'ok'
  const ready: Readiness[] = [
    { id: 'claude', section: 'verbindungen', ready: claudeReady },
    { id: 'github', section: 'verbindungen', ready: !!projects?.length },
    { id: 'kalender', section: 'verbindungen', ready: !!(cal?.google || cal?.ics) },
    { id: 'programme', section: 'verbindungen', ready: git?.state === 'ok' },
    { id: 'bilder', section: 'verbindungen', ready: imgReady },
    { id: 'chrome', section: 'erweitert', ready: !!chrome?.enabled },
    { id: 'konten', section: 'erweitert', ready: !!accounts?.some((a) => a.enabled && a.chrome) },
    ...others.map((c) => ({ id: c.id, section: 'erweitert' as const, ready: c.enabled && c.ready }))
  ]
  const count = (g: SettingsSection): [number, number] => [ready.filter((r) => r.section === g && r.ready).length, ready.filter((r) => r.section === g).length]
  const jump = (id: string): void => {
    setSection(sectionOf(id))
    setOpened({ id, at: Date.now() })
    setTimeout(() => page.current?.querySelector(`#conn-${CSS.escape(id)}`)?.scrollIntoView({ block: 'start', behavior: 'smooth' }), 60)
  }
  const secure = img?.secureStorage
  const current = SECTIONS.find((x) => x.id === section)!
  const [done, all] = count(section)

  return (
    <FocusCtx.Provider value={opened}>
      <PageHeader
        crumb="Werkzeuge / Einstellungen"
        title="Einstellungen"
        info={
          secure === false
            ? 'Lesende Aktionen laufen direkt, alles andere fragt nach.'
            : 'Zugangsdaten liegen verschlüsselt im Schlüsselbund deines Systems und werden nie wieder angezeigt. Lesende Aktionen laufen direkt, alles andere fragt nach.'
        }
      />
      <div className="set-layout">
        <nav className="set-nav" aria-label="Bereiche der Einstellungen">
          {SECTIONS.map((x) => {
            const warn = x.id === 'verbindungen' && health && !claudeReady
            return (
              <button
                key={x.id}
                type="button"
                className="set-nav-item"
                aria-current={x.id === section ? 'page' : undefined}
                onClick={() => {
                  setSection(x.id)
                  page.current?.scrollTo({ top: 0 })
                }}
              >
                <x.icon size={16} strokeWidth={1.5} aria-hidden="true" />
                <span className="grow ellipsis">{x.label}</span>
                {warn && (
                  <span className="set-nav-warn" role="img" aria-label="Claude ist nicht angemeldet">
                    <span className="dot" aria-hidden="true" />
                  </span>
                )}
              </button>
            )
          })}
        </nav>
        <div className="scroll conn-page set-body" ref={page} key={section}>
          <div className="set-head">
            <h2 className="set-title">{current.label}</h2>
            <p className="set-intro">{current.intro}</p>
            {all > 0 && (
              <p className="set-count">
                <span className="num">{done}</span> von <span className="num">{all}</span> bereit
              </p>
            )}
          </div>
          {secure === false && (section === 'verbindungen' || section === 'erweitert' || section === 'handy') && (
            <p className="panel empty-card notice" role="alert">
              <span className="dot" aria-hidden="true" style={{ background: 'var(--warn)' }} />
              Keine sichere Ablage auf diesem Rechner. Zugangsdaten lassen sich nicht speichern.
            </p>
          )}

          {section === 'allgemein' && (
            <div className="panel conn-list">
              <AutoApproveRow />
              <TokenRow />
              <ReviewRow />
              <CodingSkillsRow />
              <Dictation voice={voice} openaiKey={!!img?.openaiKey} onChange={load} />
              <UpdatesRow />
            </div>
          )}

          {section === 'teams' && (
            <div className="panel conn-list">
              <RoleModelsCard />
            </div>
          )}

          {section === 'verbindungen' && (
            <>
              {/* Fehlt die Anmeldung, trägt sie den Schimmer der Warnfarbe; Bereites bleibt ruhig. */}
              <div className={health && !claudeReady ? 'panel conn-list conn-need' : 'panel conn-list'}>
                <ClaudeCard health={health} checking={checking} onRecheck={recheck} />
              </div>
              <div className="panel conn-list">
                {list && <GitHub tokenSet={githubToken} projects={projects} onChange={() => (load(), loadProjects())} issues={ghIssues} />}
                <GoogleCalendar />
                <FigmaRow />
                <BlendkitRow />
                <VideoRow />
                <InstagramRow />
                <UploadPostRow />
                {img && <ImageSettings img={img} ready={imgReady} onChange={load} onJump={jump} />}
                <Programs health={health} checking={checking} onRecheck={recheck} />
              </div>
            </>
          )}

          {section === 'handy' && (
            <div className="panel conn-list">
              <CloudRow Row={ConnRow} /> {/* Cloud-Eingang */}
              {/* REMOTE: Cloud-Coding auf dem eigenen Server */}
              <CloudServerRow Row={ConnRow} />
            </div>
          )}

          {section === 'erweitert' && (
            <div className="panel conn-list">
              {chrome && <Connector c={chrome} onChange={load} />}
              {accounts && <Accounts accounts={accounts} onChange={load} onJump={jump} />}
              {others.map((c) => (
                <Connector key={c.id} c={c} onChange={load} />
              ))}
              <AddConnector onAdded={load} />
              <FilesRow />
            </div>
          )}
          {!list && (
            <p className="muted" role="status">
              Lädt
            </p>
          )}
        </div>
      </div>
    </FocusCtx.Provider>
  )
}

/** Freigaben: Auto-Modus (Standard) wie bei Claude Code. Aus: eine Freigabe pro Anfrage, dazu der alte Schalter für Leichtes. */
function AutoApproveRow(): React.JSX.Element {
  const [modus, setModus] = useState(true)
  const [auto, setAuto] = useState(false)
  useEffect(() => {
    void window.bax.autoModus().then(setModus)
    void window.bax.autoApprove().then(setAuto)
  }, [])
  return (
    <>
      <ConnRow
        id="auto-modus"
        title="Auto-Modus für Freigaben"
        tip="Wie der Auto-Modus von Claude Code: Die Teams arbeiten ohne Rückfrage, auch beim Bauen, Testen, Installieren, Git im Arbeitsordner und beim Erzeugen von Bildern und Videos. Unklares prüft BaxOS kurz selbst. Eine Karte kommt nur bei Heiklem: Veröffentlichen, Senden, Push, Deploy, Löschen in Diensten, Zugangsdaten. Gesperrtes bleibt gesperrt, das Budget gilt weiter."
        action={<Switch checked={modus} label="Auto-Modus für Freigaben" onChange={(v) => void window.bax.setAutoModus(v).then(setModus)} />}
      />
      {!modus && (
        <ConnRow
          id="automatik"
          title="Unriskantes automatisch freigeben"
          tip="BaxOS gibt leichte Werkzeuge selbst frei, auch verkettet: Tests, Typprüfung, Analyse, Bauen, Installieren aus der Projektdatei (zum Beispiel npx tsc, npx vitest, npm run build, flutter analyze). Lesebefehle im Projekt laufen ohne Rückfrage. Alles andere fragt einmal pro Anfrage, danach arbeitet das Team durch. Veröffentlichen, Löschen, sehr token-intensive Aufgaben und Unklares fragen immer einzeln. Gesperrte Befehle bleiben gesperrt."
          action={<Switch checked={auto} label="Unriskantes automatisch freigeben" onChange={(v) => void window.bax.setAutoApprove(v).then(setAuto)} />}
        />
      )}
    </>
  )
}

/** Wie TOKEN_SCHWELLEN in anfrageFreigabe.ts; der Main-Prozess prüft den Wert. */
const SCHWELLEN = [200_000, 500_000, 1_000_000, 2_000_000]

/** Schwelle für sehr token-intensive Aufgaben. */
function TokenRow(): React.JSX.Element {
  const [n, setN] = useState(500_000)
  useEffect(() => void window.bax.tokenSchwelle().then(setN), [])
  return (
    <ConnRow
      id="token-schwelle"
      title="Freigabe ab so vielen Token"
      tip="Erreicht eine Aufgabe diese Schwelle, fragt BaxOS dich einzeln, nach dem echten Verbrauch. Ohne Auto-Modus schon vor dem Start nach der Schätzung (klein 60.000, mittel 200.000, groß 500.000). Nach deinem Ja fragt BaxOS erst wieder, wenn noch einmal so viel verbraucht ist."
      action={<Select label="Freigabe ab so vielen Token" value={String(n)} onChange={(v) => void window.bax.setTokenSchwelle(Number(v)).then(setN)} options={SCHWELLEN.map((x) => ({ value: String(x), label: `${x.toLocaleString('de-DE')} Token${x === 500_000 ? ' (Standard)' : ''}` }))} />}
    />
  )
}

/** Prüfung: aus = Plan, Ausführung, Ergebnis. An = Prüfung und Kritik mit bis zu zwei Nachbesserungen. */
function ReviewRow(): React.JSX.Element {
  const [on, setOn] = useState(false)
  useEffect(() => void window.bax.review().then(setOn), [])
  return (
    <ConnRow
      id="pruefung"
      title="Ergebnisse prüfen lassen"
      tip="Aus (empfohlen): Jede Aufgabe läuft einmal, das Ergebnis kommt direkt zu dir. Nur fertige Bilder und Videos von Design, Marketing und Content sieht sich immer ein Kritiker an: unter der Mindestnote gehen sie bis zu zweimal zurück. An: Ein zweites Modell prüft das Ergebnis gegen Kriterien, Kritiker bewerten es, bei Mängeln wird bis zu zweimal nachgebessert. Das kostet deutlich mehr. Tests in Projekten laufen in beiden Fällen."
      action={<Switch checked={on} label="Ergebnisse prüfen lassen" onChange={(v) => void window.bax.setReview(v).then(setOn)} />}
    />
  )
}

/** TERMINAL-KONTEXT: Standard-Skills, die jedes Coding-Team bei jeder Aufgabe nutzt. Vorbelegt mit Ponytail. */
function CodingSkillsRow(): React.JSX.Element {
  const [stand, setStand] = useState<CodingSkillsStand | null>(null)
  const [text, setText] = useState('')
  useEffect(() => void window.bax.codingSkills().then((s) => (setStand(s), setText(s.list.join(', ')))), [])
  const save = (): void => void window.bax.setCodingSkills(text).then((s) => (setStand(s), setText(s.list.join(', '))))
  const fehlt = stand ? stand.list.filter((n) => !stand.gefunden.some((g) => g.name === n)) : []
  return (
    <ConnRow
      id="coding-skills"
      title="Standard-Skills für Coding"
      tip="Jedes Coding-Team nutzt diese Skills bei jeder Aufgabe automatisch, ohne /name. Installierte Claude-Code-Plugins und Skills (~/.claude) gehen vor, sonst ein BaxOS-Skill gleichen Namens. Mehrere Namen mit Komma trennen."
      status={stand ? <span className="muted">{stand.gefunden.map((g) => `${g.aufruf} (${g.quelle})`).join(', ') || 'Noch keiner installiert.'}{fehlt.length ? ` Nicht gefunden: ${fehlt.join(', ')}.` : ''}</span> : undefined}
      action={<input id="coding-skills-input" className="mono" aria-label="Standard-Skills für Coding" autoComplete="off" spellCheck={false} placeholder="ponytail" value={text} onChange={(e) => setText(e.target.value)} onBlur={save} onKeyDown={(e) => e.key === 'Enter' && save()} />}
    />
  )
}

/** Updates: aktuelle Fassung und „Jetzt suchen“. Der Knopf zum Laden steht wie bisher unten in der Seitenleiste. */
function UpdatesRow(): React.JSX.Element {
  const [info, setInfo] = useState<UpdateInfo | null>(null)
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => void window.bax.updateCheck().then(setInfo, () => setInfo(null)), [])
  const label = !info ? 'wird geprüft' : info.state === 'aktuell' ? `${info.current} aktuell` : info.state === 'fehler' ? 'Suche fehlgeschlagen' : info.latest ? `${info.latest} bereit` : info.current
  return (
    <ConnRow
      id="updates"
      title="Updates"
      state={<span className={info?.state === 'aktuell' ? 'chip ok' : info && info.state !== 'fehler' ? 'chip state-wartet' : 'chip'}>{label}</span>}
      action={
        <button
          type="button"
          className="btn ghost"
          disabled={busy}
          onClick={() => {
            setBusy(true)
            void checkNow()
              .then((m) => {
                setNote(m)
                return window.bax.updateCheck().then(setInfo)
              })
              .finally(() => setBusy(false))
          }}
        >
          {busy ? 'Sucht' : 'Jetzt suchen'}
        </button>
      }
      status={
        note && (
          <p className="muted" role="status">
            {note}
          </p>
        )
      }
    />
  )
}

/** Dateien von BaxOS: Gedächtnis-Ordner und Einstellungsdatei öffnen (wie im Menü oben links). */
function FilesRow(): React.JSX.Element {
  return (
    <ConnRow
      id="dateien"
      title="Dateien von BaxOS"
      action={
        <span className="conn-actions">
          <button type="button" className="btn ghost" onClick={() => void window.bax.openVault()}>
            <IconFolderOpen size={16} strokeWidth={1.5} aria-hidden="true" />
            Gedächtnis-Ordner
          </button>
          <button type="button" className="btn ghost" onClick={() => void window.bax.openSettings()}>
            <IconDocSettings size={16} strokeWidth={1.5} aria-hidden="true" />
            Einstellungsdatei
          </button>
        </span>
      }
    />
  )
}

const STATE_TEXT = { ok: 'angemeldet', fehlt: 'nicht angemeldet', unbekannt: 'unbekannt' } as const

/** Erste Karte: Claude-Anmeldung mit „Erneut prüfen“ und Anleitung in zwei Schritten. */
const LOGIN_CMD = 'claude auth login'

function ClaudeCard({ health, checking, onRecheck }: { health: HealthReport | null; checking: boolean; onRecheck: () => void }): React.JSX.Element {
  const c = health?.items.find((i) => i.id === 'claude')
  const state = c?.state
  const [login, setLogin] = useState<'' | 'laeuft'>('')
  const [msg, setMsg] = useState('')
  const [copied, setCopied] = useState(false)
  // Startet nur das offizielle Programm. Es öffnet den Browser, BaxOS sieht keine Zugangsdaten.
  const start = (): void => {
    setLogin('laeuft')
    setMsg('')
    void window.bax
      .claudeLogin()
      .then(setMsg, () => setMsg('Die Anmeldung ließ sich nicht starten.'))
      .finally(() => {
        setLogin('')
        onRecheck()
      })
  }
  const recheckBtn = (
    <button className="btn ghost" disabled={checking} onClick={onRecheck}>
      {checking ? 'Wird geprüft' : 'Erneut prüfen'}
    </button>
  )
  return (
    <ConnRow
      id="claude"
      title="Claude"
      tip="Alle Teams arbeiten mit deiner Anmeldung bei Claude Code auf diesem Rechner. BaxOS hat kein eigenes Login und kein eigenes Passwort."
      state={<span className={state === 'ok' ? 'chip ok' : state === 'fehlt' ? 'chip state-fehler' : 'chip state-wartet'}>{checking && !c ? 'wird geprüft' : state ? STATE_TEXT[state] : 'wird geprüft'}</span>}
      action={
        state === 'ok' ? (
          recheckBtn
        ) : (
          <Tip text="Startet die offizielle Anmeldung von Claude Code. Sie öffnet deinen Browser, du meldest dich mit deinem Claude-Konto an.">
            <button className="btn primary" disabled={login === 'laeuft'} onClick={start}>
              {login === 'laeuft' ? 'Warte auf den Browser' : 'Bei Claude anmelden'}
            </button>
          </Tip>
        )
      }
      status={
        (state === 'unbekannt' || login === 'laeuft' || msg) && (
          <>
            {state === 'unbekannt' && c && <p className="card-text">{c.detail}</p>}
            {login === 'laeuft' && (
              <p className="muted notice" role="status">
                <span className="dot live" aria-hidden="true" />
                <span className="grow">Melde dich im Browser an, danach prüft BaxOS von selbst. Höchstens fünf Minuten.</span>
                <button className="btn ghost" onClick={() => void window.bax.claudeLoginCancel()}>
                  Abbrechen
                </button>
              </p>
            )}
            {msg && (
              <p className="error-text" role="alert">
                {msg}
              </p>
            )}
          </>
        )
      }
    >
      {state === 'ok' && c && <p className="card-text">{c.detail}</p>}
      {state !== 'ok' && (
        <>
          <div className="card-actions">{recheckBtn}</div>
          <Disclosure className="guide" summary="Lieber im Terminal anmelden">
            <ol>
              {LOGIN_STEPS.map(([t, d]) => (
                <li key={t}>
                  <strong>{t}</strong>
                  <span>{d}</span>
                </li>
              ))}
            </ol>
            <div className="secret">
              <span className="field-label">Befehl</span>
              <code className="cmd-line">{LOGIN_CMD}</code>
              <button
                className="btn"
                onClick={() =>
                  void navigator.clipboard.writeText(LOGIN_CMD).then(
                    () => setCopied(true),
                    () => setCopied(false)
                  )
                }
              >
                {copied ? 'Kopiert' : 'Kopieren'}
              </button>
            </div>
          </Disclosure>
        </>
      )}
    </ConnRow>
  )
}

/** Programme auf diesem Rechner, aus dem Selbsttest. */
function Programs({ health, checking, onRecheck }: { health: HealthReport | null; checking: boolean; onRecheck: () => void }): React.JSX.Element {
  const items = health?.items.filter((i) => i.id !== 'claude') ?? []
  const found = items.filter((i) => i.state === 'ok').length
  const git = items.find((i) => i.id === 'git')
  // „Gefunden.“ und „Nicht gefunden.“ sagt schon der Zustand, der Rest des Satzes wandert in den Tooltip.
  const rest = (d: string): string => d.replace(/^(Nicht )?[Gg]efunden\.\s*/, '')
  return (
    <ConnRow
      id="programme"
      title="Programme auf diesem Rechner"
      tip={health?.path === 'ergaenzt' ? 'Der Suchpfad deiner Anmelde-Shell ließ sich nicht lesen. BaxOS sucht zusätzlich an den üblichen Orten.' : undefined}
      state={!health ? <span className="chip" role="status">wird geprüft</span> : git && git.state !== 'ok' ? <span className="chip state-wartet">Git fehlt</span> : <span className="chip ok"><span className="mono">{found}</span> von <span className="mono">{items.length}</span> gefunden</span>}
      action={
        <button className="btn ghost" disabled={checking} onClick={onRecheck}>
          {checking ? 'Wird geprüft' : 'Erneut prüfen'}
        </button>
      }
      status={git && git.state !== 'ok' && <p className="card-text">{git.detail}</p>}
    >
      <ul className="rows" aria-label="Programme">
        {items.map((i) => (
          <li key={i.id} className="prog-row">
            <span className="prog-name">{i.label}</span>
            <span className={i.state === 'ok' ? 'chip ok' : i.id === 'git' ? 'chip state-wartet' : 'chip'}>{i.state === 'ok' ? 'gefunden' : 'nicht gefunden'}</span>
            {rest(i.detail) && i.id !== 'git' && <InfoTip text={rest(i.detail)} label={`Hinweis zu ${i.label}`} />}
          </li>
        ))}
      </ul>
    </ConnRow>
  )
}

const ROUTES: { id: VoiceRoute; label: string }[] = [
  { id: 'auto', label: 'Automatisch' },
  { id: 'lokal', label: 'Auf diesem Rechner' },
  { id: 'openai', label: 'Über OpenAI' }
]

/** Diktat: welcher Weg aktiv ist, Auswahl, und ehrlich, wann der Ton das Gerät verlässt. */
function Dictation({ voice, openaiKey, onChange }: { voice: VoiceStatus | null; openaiKey: boolean; onChange: () => void }): React.JSX.Element {
  const [model, setModel] = useState('')
  useEffect(() => setModel(voice?.openaiModel ?? ''), [voice?.openaiModel])
  const set = (patch: Parameters<typeof window.bax.setVoice>[0]): void => void window.bax.setVoice(patch).then(onChange)
  const active = voice?.active
  return (
    <ConnRow
      id="diktat"
      title="Diktat"
      tip="Im Chat und im Schnellfeld setzt das Mikrofon deine Sprache als Text an der Cursor-Stelle ein. Gesendet wird erst, wenn du es willst, die Aufnahme löscht BaxOS gleich nach der Erkennung."
      state={<span className={active ? 'chip ok' : 'chip state-wartet'}>{!voice ? 'wird geprüft' : active === 'lokal' ? 'auf diesem Rechner' : active === 'openai' ? 'über OpenAI' : 'kein Weg eingerichtet'}</span>}
      status={
        active === 'openai' && (
          <p className="notice" role="note">
            <span className="dot" aria-hidden="true" style={{ background: 'var(--warn)' }} />
            Der Ton geht zur Erkennung an OpenAI und verlässt deinen Rechner.
          </p>
        )
      }
    >
      <div className="segment self-start wrap" role="group" aria-label="Weg der Erkennung">
        {ROUTES.map((r) => (
          <button key={r.id} aria-pressed={voice?.route === r.id} onClick={() => set({ route: r.id })}>
            {r.label}
          </button>
        ))}
      </div>
      {voice?.route !== 'openai' && <p className="muted">{voice?.route === 'lokal' ? 'Der Ton bleibt auf dem Gerät.' : 'Mit Whisper bleibt der Ton auf dem Gerät, sonst geht er an OpenAI.'}</p>}
      {voice && !voice.active && (
        <p className="notice" role="note">
          <span className="dot" aria-hidden="true" style={{ background: 'var(--warn)' }} />
          {voice.missing}
        </p>
      )}
      <div className="secret">
        <span className="field-label">Whisper</span>
        <span className={voice?.whisper ? 'chip ok' : 'chip'}>{voice?.whisper ? 'gefunden' : 'nicht gefunden'}</span>
      </div>
      {voice?.route !== 'lokal' && (
        <>
          <Secret name="OPENAI_API_KEY" label="OpenAI-Schlüssel" tip="Derselbe Schlüssel wie bei Bildern über OpenAI." set={openaiKey} onChange={onChange} />
          <form
            className="secret"
            onSubmit={(e) => {
              e.preventDefault()
              if (model.trim()) set({ openaiModel: model.trim() })
            }}
          >
            <label htmlFor="voice-model">Modell bei OpenAI</label>
            <input id="voice-model" className="mono" autoComplete="off" spellCheck={false} value={model} onChange={(e) => setModel(e.target.value)} />
            <button className="btn" type="submit" disabled={!model.trim() || model.trim() === voice?.openaiModel}>
              Übernehmen
            </button>
          </form>
        </>
      )}
    </ConnRow>
  )
}

/** Feld für einen geheimen Wert. Der Zustand steht im Chip daneben, nicht im Platzhalter. */
function Secret({ name, label, tip, set, onChange }: { name: string; label: string; tip?: string; set: boolean; onChange: () => void }): React.JSX.Element {
  const [value, setValue] = useState('')
  const [msg, setMsg] = useState('')
  const [failed, setFailed] = useState(false)
  const store = (v: string): void =>
    void window.bax.setSecret(name, v).then((err) => {
      setMsg(err || (v ? 'Gespeichert' : 'Entfernt'))
      setFailed(!!err)
      if (!err) setValue('')
      onChange()
    })
  const id = `secret-${name}`
  return (
    <form
      className="secret"
      onSubmit={(e) => {
        e.preventDefault()
        if (value.trim()) store(value)
      }}
    >
      {tip ? (
        <span className="field-label with-tip">
          <label htmlFor={id}>{label}</label>
          <InfoTip text={tip} label={`Hinweis zu ${label}`} />
        </span>
      ) : (
        <label htmlFor={id}>{label}</label>
      )}
      <input id={id} type={/(MCP_URL|CLIENT_ID)$/.test(name) ? 'text' : 'password'} autoComplete="off" spellCheck={false} placeholder={set ? '••••••••' : undefined} aria-description={set ? 'Gespeichert, ein neuer Wert ersetzt ihn' : undefined} value={value} onChange={(e) => setValue(e.target.value)} />
      <button className="btn" type="submit" disabled={!value.trim()}>
        Speichern
      </button>
      {set && (
        <button className="btn" type="button" onClick={() => store('')}>
          Entfernen
        </button>
      )}
      <span className={set ? 'chip ok' : 'chip'}>{set ? 'gesetzt' : 'fehlt'}</span>
      {msg && (
        <span className={failed ? 'error-text full' : 'muted'} role={failed ? 'alert' : 'status'}>
          {msg}
        </span>
      )}
    </form>
  )
}

function Connector({ c, onChange, nested }: { c: ConnectorInfo; onChange: () => void; nested?: boolean }): React.JSX.Element {
  const update = (patch: Parameters<typeof window.bax.updateConnector>[1]): void => void window.bax.updateConnector(c.id, patch).then(onChange)
  const teams = c.teams === 'alle' ? TEAMS.map((t) => t.id) : c.teams
  const toggleTeam = (id: TeamId): void => {
    const next = teams.includes(id) ? teams.filter((t) => t !== id) : [...teams, id]
    update({ teams: next.length === TEAMS.length ? 'alle' : next })
  }
  const state = !c.enabled ? 'aus' : c.ready ? 'aktiv' : 'Zugangsdaten fehlen'
  const chip = <span className={c.enabled && c.ready ? 'chip ok' : c.enabled ? 'chip state-wartet' : 'chip'}>{state}</span>
  const toggle = (
    <Tip text={c.enabled ? 'Ausschalten' : 'Einschalten'}>
      <button className="switch" role="switch" aria-checked={c.enabled} aria-label={c.label} onClick={() => update({ enabled: !c.enabled })} />
    </Tip>
  )
  const [sure, setSure] = useState(false)
  const remove = (): void => {
    if (!sure) return setSure(true)
    void window.bax.removeConnector(c.id).then(onChange)
  }
  const hint = CONNECTOR_HINT[c.id] ?? c.hint
  const warn = CONNECTOR_WARN[c.id] && (
    <p className="notice" role="note">
      <span className="dot" aria-hidden="true" style={{ background: 'var(--warn)' }} />
      {CONNECTOR_WARN[c.id]}
    </p>
  )
  const body = (
    <>
      {c.custom && (
        <div className="secret">
          <span className="field-label">Adresse</span>
          <code className="mono grow ellipsis" title={c.url}>
            {c.url}
          </code>
          <button className="btn" type="button" onClick={remove} onBlur={() => setSure(false)}>
            {sure ? 'Wirklich entfernen?' : 'Verbindung entfernen'}
          </button>
        </div>
      )}
      {c.secrets
        .filter((x) => !(nested && x.name === 'GITHUB_TOKEN'))
        .map((x) => (
          <Secret key={x.name} {...x} onChange={onChange} />
        ))}
      <div className="team-checks" role="group" aria-label={`Teams für ${c.label}`}>
        <span className="field-label">Teams</span>
        {TEAMS.map((t) => (
          <button key={t.id} className="pill" aria-pressed={teams.includes(t.id)} onClick={() => toggleTeam(t.id)}>
            {t.name}
          </button>
        ))}
      </div>
    </>
  )
  if (nested)
    return (
      <section className="conn-sub" aria-label={c.label}>
        <div className="conn-head">
          <h4 className="grow with-tip">
            {c.id === 'github' ? 'Issues und Pull Requests' : c.label}
            {hint && <InfoTip text={hint} label={`Hinweis zu ${c.label}`} />}
          </h4>
          {chip}
          {toggle}
        </div>
        {warn}
        {body}
      </section>
    )
  return (
    <ConnRow id={c.id} title={c.label} tip={hint} state={chip} action={toggle} status={warn}>
      {body}
    </ConnRow>
  )
}

/** Eigene Verbindung: ein MCP-Server über seine Webadresse, etwa Uizze. Der Token geht direkt in die sichere Ablage. */
function AddConnector({ onAdded }: { onAdded: () => void }): React.JSX.Element {
  const [label, setLabel] = useState('')
  const [url, setUrl] = useState('')
  const [token, setToken] = useState('')
  const [header, setHeader] = useState('')
  const [msg, setMsg] = useState('')
  const [busy, setBusy] = useState(false)
  const submit = (e: React.FormEvent): void => {
    e.preventDefault()
    setBusy(true)
    void window.bax
      .addConnector({ label, url, ...(token.trim() ? { token } : {}), ...(header.trim() ? { header } : {}) })
      .then((err) => {
        setMsg(err)
        if (!err) {
          setLabel('')
          setUrl('')
          setToken('')
          setHeader('')
          onAdded()
        }
      })
      .finally(() => setBusy(false))
  }
  return (
    <ConnRow
      id="eigene"
      title="Eigene Verbindung"
      desc="Weitere Dienste über ihren MCP-Server anbinden, zum Beispiel Uizze."
      tip="Trage Name, Adresse und, falls nötig, den Token des Dienstes ein. Danach steht die Verbindung oben in der Liste und gilt für alle Teams; du kannst die Teams dort einschränken. Lese-Werkzeuge laufen ohne Rückfrage, alles andere fragt vorher im Master nach."
    >
      <form className="conn-add" onSubmit={submit} aria-label="Eigene Verbindung hinzufügen">
        <div className="secret">
          <label htmlFor="eigen-name">Name</label>
          <input id="eigen-name" autoComplete="off" maxLength={40} placeholder="Uizze" value={label} onChange={(e) => setLabel(e.target.value)} />
        </div>
        <div className="secret">
          <label htmlFor="eigen-url">Adresse</label>
          <input id="eigen-url" type="url" className="mono" autoComplete="off" spellCheck={false} placeholder="https://uizze.com/mcp" value={url} onChange={(e) => setUrl(e.target.value)} />
        </div>
        <div className="secret">
          <span className="field-label with-tip">
            <label htmlFor="eigen-token">Token</label>
            <InfoTip text="Wird als „Authorization: Bearer …“ mitgeschickt und verschlüsselt abgelegt. Leer lassen, wenn der Dienst keinen braucht." label="Hinweis zum Token" />
          </span>
          <input id="eigen-token" type="password" autoComplete="off" spellCheck={false} value={token} onChange={(e) => setToken(e.target.value)} />
        </div>
        <div className="secret">
          <span className="field-label with-tip">
            <label htmlFor="eigen-header">Kopfzeile</label>
            <InfoTip text="Nur nötig, wenn der Dienst den Token in einer anderen Kopfzeile erwartet, etwa X-API-Key. Dann geht der Token ohne „Bearer“ hinein." label="Hinweis zur Kopfzeile" />
          </span>
          <input id="eigen-header" className="mono" autoComplete="off" spellCheck={false} placeholder="Authorization" value={header} onChange={(e) => setHeader(e.target.value)} />
        </div>
        <div className="conn-add-foot">
          <button className="btn primary" type="submit" disabled={busy || !label.trim() || !url.trim()}>
            Hinzufügen
          </button>
          {msg && (
            <span className="error-text" role="alert">
              {msg}
            </span>
          )}
        </div>
      </form>
    </ConnRow>
  )
}

/** Team-Auswahl als Schalter-Pillen, wie bei den Verbindungen. */
function TeamPills({ label, teams, onToggle }: { label: string; teams: TeamId[]; onToggle: (id: TeamId) => void }): React.JSX.Element {
  return (
    <div className="team-checks" role="group" aria-label={label}>
      <span className="field-label">Teams</span>
      {TEAMS.map((t) => (
        <button key={t.id} className="pill" aria-pressed={teams.includes(t.id)} onClick={() => onToggle(t.id)}>
          {t.name}
        </button>
      ))}
    </div>
  )
}

const toggled = (teams: TeamId[], id: TeamId): TeamId[] => (teams.includes(id) ? teams.filter((t) => t !== id) : [...teams, id])

function GitHub({ tokenSet, projects, issues, onChange }: { tokenSet: boolean; projects: ProjectInfo[] | null; issues?: ConnectorInfo; onChange: () => void }): React.JSX.Element {
  const [repo, setRepo] = useState('')
  const [working, setWorking] = useState('')
  const [error, setError] = useState('')
  const [editor, setEditor] = useState(true)
  const load = onChange
  useEffect(() => void window.bax.editorStatus().then((s) => setEditor(s.found)), [])
  const run = (label: string, job: () => Promise<string>): void => {
    setWorking(label)
    setError('')
    void job()
      .then(
        (err) => {
          setError(err)
          if (!err) setRepo('')
        },
        () => setError('Das hat nicht geklappt. Versuch es noch einmal.')
      )
      .finally(() => {
        setWorking('')
        load()
      })
  }
  const valid = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo.trim())
  return (
    <ConnRow
      id="github"
      title="GitHub und Projekte"
      tip="Mit einem verbundenen Repo arbeitet das Coding-Team in deinem Code, auf einem eigenen Branch. Pushen und Pull Requests löst du selbst aus."
      state={<span className={projects?.length ? 'chip ok' : 'chip'}>{projects?.length ? `${projects.length} ${projects.length === 1 ? 'Projekt' : 'Projekte'}` : 'kein Projekt'}</span>}
      status={
        (working || error) && (
          <>
            {working && (
              <p className="muted notice" role="status">
                <span className="dot live" aria-hidden="true" />
                {working}
              </p>
            )}
            {error && (
              <p className="error-text" role="alert">
                {error}
              </p>
            )}
          </>
        )
      }
    >
      <Secret name="GITHUB_TOKEN" label="Token" tip="Ohne Token klappen nur öffentliche Repos und lokale Ordner mit eigener Anmeldung. Pull Requests brauchen das Token." set={tokenSet} onChange={onChange} />
      <form
        className="secret"
        onSubmit={(e) => {
          e.preventDefault()
          if (valid && !working) run('Repo wird geklont', () => window.bax.connectRepo(repo.trim()))
        }}
      >
        <label htmlFor="gh-repo">Repo</label>
        <input id="gh-repo" autoComplete="off" spellCheck={false} placeholder="immomvp/app" value={repo} onChange={(e) => setRepo(e.target.value)} />
        <button className="btn" type="submit" disabled={!valid || !!working}>
          Repo verbinden
        </button>
        <button className="btn" type="button" disabled={!!working} onClick={() => run('Ordner wird geprüft', () => window.bax.connectFolder())}>
          Lokalen Ordner verbinden
        </button>
      </form>
      {/* ABLAGE: Content gehört nicht in ein Produkt-Repo. */}
      <AblageHinweis projects={projects} onDone={load} />
      {projects && projects.length > 0 && (
        <ul className="rows" aria-label="Verbundene Projekte">
          {projects.map((p) => (
            <ProjectRow key={p.id} p={p} onChange={load} editor={editor} />
          ))}
        </ul>
      )}
      {issues && <Connector c={issues} onChange={onChange} nested />}
    </ConnRow>
  )
}

/** ABLAGE: Arbeitet Content noch in einem GitHub-Repo (ohne eigene Ablage), steht hier, wie es umzieht. */
function AblageHinweis({ projects, onDone }: { projects: ProjectInfo[] | null; onDone: () => void }): React.JSX.Element | null {
  const [r, setR] = useState<{ ok: boolean; text: string } | null>(null)
  const [laeuft, setLaeuft] = useState(false)
  const imRepo = projects?.find((p) => p.repo && !p.ablage && p.teams.includes('content'))
  if (!projects || projects.some((p) => p.ablage && p.teams.includes('content')) || (!imRepo && !r)) return r ? <p className={r.ok ? 'muted' : 'error-text'} role={r.ok ? 'status' : 'alert'}>{r.text}</p> : null
  return (
    <div className="notice" role="status">
      {imRepo && <span className="grow">Content arbeitet im Repo {imRepo.name}. Seine Arbeit gehört in eine eigene Ablage, sonst landet sie dort auf Branches.</span>}
      {imRepo && (
        <button
          className="btn"
          disabled={laeuft}
          onClick={() => {
            setLaeuft(true)
            void window.bax.setupAblage('content').then((x) => {
              setLaeuft(false)
              setR(x)
              onDone()
            })
          }}
        >
          Content-Ablage einrichten
        </button>
      )}
      {r && <span className={r.ok ? 'muted' : 'error-text'}>{r.text}</span>}
    </div>
  )
}

function ProjectRow({ p, onChange, editor }: { p: ProjectInfo; onChange: () => void; editor: boolean }): React.JSX.Element {
  const [msg, setMsg] = useState('')
  // ORDNER WECHSELN: Ergebnis des Wechsels (Hinweis oder Grund, warum es nicht ging).
  const [wechsel, setWechsel] = useState<{ ok: boolean; text: string } | null>(null)
  const ordnerWechseln = (): void =>
    void window.bax.changeProjectFolder(p.id).then((r) => {
      setWechsel(r.text ? r : null)
      if (r.ok && r.text) onChange()
    })
  // LIEFERN: Branch je Chat ist der Standard, ausdrücklich gewählte Arbeitsweisen bleiben.
  const mode = p.mode ?? 'chat'
  const [aufraeumen, setAufraeumen] = useState('')
  const state = !p.exists ? 'Ordner fehlt' : p.error ? 'nicht lesbar' : p.clean ? 'sauber' : `${p.dirty} ${p.dirty === 1 ? 'Änderung' : 'Änderungen'} offen`
  const chip = !p.exists || p.error ? 'chip state-fehler' : p.clean ? 'chip ok' : 'chip state-wartet'
  return (
    <li className="row-item">
      <div className="conn-head">
        <h3 className="grow">
          {p.name}
          {p.repo && <span className="muted"> · {p.repo}</span>}
        </h3>
        <span className={chip}>{state}</span>
        {editor && p.exists && (
          <button className="btn ghost" onClick={() => void window.bax.openProjectInEditor(p.id).then(setMsg)}>
            In VS Code öffnen
          </button>
        )}
        {p.repo && !p.baxosKlon && (
          <Tip text="Stellt das Projekt auf einen anderen lokalen Klon desselben Repos um, etwa deinen Projektordner. Einstellungen bleiben, der alte Ordner bleibt auf der Platte.">
            <button className="btn ghost" onClick={ordnerWechseln}>
              Ordner wechseln
            </button>
          </Tip>
        )}
        <Tip text="Trennt das Projekt von BaxOS. Auf der Platte bleibt alles.">
          <button className="btn ghost" onClick={() => void window.bax.removeProject(p.id).then(onChange)}>
            Trennen
          </button>
        </Tip>
      </div>
      <div className="path">
        {p.path}
        {p.branch && ` · ${p.branch}`}
        {p.defaultBranch && p.branch !== p.defaultBranch && ` · Standard ${p.defaultBranch}`}
      </div>
      {p.error && <p className="error-text">{p.error}</p>}
      {msg && (
        <p className="error-text" role="alert">
          {msg}
        </p>
      )}
      {/* ORDNER WECHSELN: BaxOS arbeitet in seinem eigenen Klon, nicht im Ordner von Thomas. */}
      {p.baxosKlon && p.repo && !wechsel?.ok && (
        <div className="notice" role="status">
          <span className="grow">BaxOS arbeitet hier in seinem eigenen Klon. Damit das Team in deinem Projektordner arbeitet und deine laufende App die Änderungen sieht, wähle ihn mit „Ordner wechseln“.</span>
          <button className="btn" onClick={ordnerWechseln}>
            Ordner wechseln
          </button>
        </div>
      )}
      {wechsel && (
        <p className={wechsel.ok ? 'muted' : 'error-text'} role={wechsel.ok ? 'status' : 'alert'}>
          {wechsel.text}
        </p>
      )}
      {p.ablage && (
        <p className="notice" role="note">
          Ablage des Teams: lokal, ohne GitHub. Das Team arbeitet direkt auf main, alle Chats sehen denselben Stand. Nichts wird gepusht.
        </p>
      )}
      {!p.ablage && (
        <div className="secret">
          <span className="field-label with-tip">
            Arbeitsweise
            <InfoTip label="Hinweis zur Arbeitsweise" text="Branch je Chat (Standard): jeder Chat arbeitet in deinem Projektordner auf seinem eigenen Branch, deine laufende App sieht die Änderungen sofort, Folgenachrichten bauen darauf auf. Belegt schon ein anderer Chat den Ordner oder liegen dort offene Änderungen, arbeitet der Chat in einer eigenen Arbeitskopie. Nach „Freigeben“ liefert BaxOS aus und räumt auf. Arbeitskopie je Aufgabe: jede Aufgabe bekommt eine Kopie unter ~/BaxOS/worktrees. Ordner je Aufgabe: jede Aufgabe einen eigenen Branch im Projektordner." />
          </span>
          <div className="segment wrap" role="group" aria-label={`Arbeitsweise für ${p.name}`}>
            <button aria-pressed={mode === 'chat'} onClick={() => void window.bax.updateProject(p.id, { mode: 'chat' }).then(onChange)}>
              Branch je Chat
            </button>
            <button aria-pressed={mode === 'worktree'} onClick={() => void window.bax.updateProject(p.id, { mode: 'worktree' }).then(onChange)}>
              Arbeitskopie je Aufgabe
            </button>
            <button aria-pressed={mode === 'direkt'} onClick={() => void window.bax.updateProject(p.id, { mode: 'direkt' }).then(onChange)}>
              Ordner je Aufgabe
            </button>
          </div>
        </div>
      )}
      {/* LIEFERN: einmal aufräumen, was schon zusammengeführt ist. */}
      {p.exists && !p.ablage && (
        <div className="notice" role="status">
          <Tip text="Entfernt Arbeitskopien und lokale Branches baxos/…, die schon zusammengeführt sind. Nichts mit offenen Änderungen, nichts, woran ein Chat gerade arbeitet.">
            <button className="btn ghost" disabled={aufraeumen === '…'} onClick={() => (setAufraeumen('…'), void window.bax.cleanupProject(p.id).then(setAufraeumen))}>
              Alte Arbeitskopien aufräumen
            </button>
          </Tip>
          {aufraeumen && aufraeumen !== '…' && <span className="muted">{aufraeumen}</span>}
        </div>
      )}
      {mode === 'direkt' && (
        <p className="notice" role="note">
          <span className="dot" aria-hidden="true" style={{ background: 'var(--warn)' }} />
          Wechselt deinen Branch und geht nur, wenn im Ordner nichts offen ist.
        </p>
      )}
      {/* PROJEKTWISSEN: was das Team vom Projekt lädt, Einwilligung „Projekt-Hooks ausführen“. */}
      {p.exists && <ProjektWissenFeld projectId={p.id} />}
      {!p.ablage && <ImplementSettings projectId={p.id} name={p.name} />}
      {p.repo && (
        <div className="secret">
          <span className="field-label with-tip">
            Push vom Cloud-Server
            <InfoTip label="Hinweis zum Push vom Cloud-Server" text="Erlaubt dem Cloud-Server (mit GitHub-Token dort), den Arbeits-Branch schon vor der Prüfung auf GitHub zu pushen. Achtung: Das startet GitHub Actions und andere CI des Repos mit ungeprüftem Code. Änderungen an .github/ und anderen CI-Dateien pusht der Server nie. Standard: aus." />
          </span>
          <div className="segment" role="group" aria-label={`Push vom Cloud-Server für ${p.name}`}>
            <button aria-pressed={p.remotePush !== true} onClick={() => void window.bax.updateProject(p.id, { remotePush: false }).then(onChange)}>
              Aus
            </button>
            <button aria-pressed={p.remotePush === true} onClick={() => void window.bax.updateProject(p.id, { remotePush: true }).then(onChange)}>
              Vor der Prüfung pushen
            </button>
          </div>
        </div>
      )}
      <TeamPills label={`Teams für ${p.name}`} teams={p.teams} onToggle={(id) => void window.bax.updateProject(p.id, { teams: toggled(p.teams, id) }).then(onChange)} />
      {p.allowedCommands && p.allowedCommands.length > 0 && (
        <div className="allowed">
          <span className="field-label with-tip">
            Immer erlaubt
            <InfoTip label="Hinweis zu erlaubten Befehlen" text="Diese Befehle laufen in diesem Projekt ohne Rückfrage. „…“ heißt: mit beliebigen weiteren Angaben, zum Beispiel jede Testdatei. Nach dem Entziehen fragt das Team wieder im Master." />
          </span>
          <ul className="allowed-list" aria-label={`Dauerhaft erlaubte Befehle in ${p.name}`}>
            {p.allowedCommands.map((c) => (
              <li key={c}>
                <code className="mono">{c}</code>
                <button className="btn ghost" onClick={() => void window.bax.revokeCommand(p.id, c).then(onChange)}>
                  Entziehen
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
      {p.shadowed.length > 0 && <p className="muted">Für {p.shadowed.map((t) => TEAMS.find((x) => x.id === t)?.name).join(' und ')} gilt ein anderes Projekt weiter oben. Je Team arbeitet nur das erste.</p>}
      {p.teams.length === 0 && <p className="muted">Kein Team zugeordnet. Das Projekt ruht.</p>}
    </li>
  )
}

const GUIDE: [string, string][] = [
  ['iCal-Adresse zum Lesen', 'Öffne calendar.google.com am Computer, Zahnrad → Einstellungen. Links unter „Meine Kalender“ deinen Kalender wählen. Unter „Kalender integrieren“ steht „Privatadresse im iCal-Format“. Kopiere sie und trag sie hier ein. Sie ist geheim: wer sie kennt, sieht deine Termine.'],
  ['Projekt anlegen', 'Öffne console.cloud.google.com und lege ein neues Projekt an, zum Beispiel „BaxOS“.'],
  ['Calendar API aktivieren', 'Im Projekt unter „APIs und Dienste“ → „Bibliothek“ nach „Google Calendar API“ suchen und aktivieren.'],
  ['Zustimmungsbildschirm', 'Unter „APIs und Dienste“ → „OAuth-Zustimmungsbildschirm“ den Typ „Extern“ wählen, einen Namen eintragen und deine eigene Google-Adresse unter „Testnutzer“ hinzufügen. Veröffentlichen musst du nichts.'],
  ['Anmeldedaten anlegen', 'Unter „Anmeldedaten“ → „Anmeldedaten erstellen“ → „OAuth-Client-ID“ den Typ „Desktop-App“ wählen. Client-ID und Client-Secret hier eintragen.'],
  ['Verbinden', '„Mit Google verbinden“ öffnet die Anmeldung im Browser. Google warnt, dass die App nicht geprüft ist: das ist dein eigener Client, über „Weiter“ geht es weiter. BaxOS bekommt nur Zugriff auf Termine.']
]

function GoogleCalendar(): React.JSX.Element {
  const [st, setSt] = useState<CalendarStatus | null>(null)
  const [working, setWorking] = useState(false)
  const [error, setError] = useState('')
  const load = useCallback(() => void window.bax.calendarStatus().then(setSt), [])
  useEffect(() => {
    load()
    return window.bax.onCalendarChanged(load)
  }, [load])
  if (!st) return <></>
  const state = st.google ? 'lesen und schreiben' : st.ics ? 'nur lesen' : 'nicht verbunden'
  const connect = (): void => {
    setWorking(true)
    setError('')
    void window.bax
      .calendarConnect()
      .then(setError, () => setError('Die Anmeldung hat nicht geklappt. Versuch es noch einmal.'))
      .finally(() => {
        setWorking(false)
        load()
      })
  }
  return (
    <ConnRow
      id="kalender"
      title="Google Kalender"
      tip={`Du siehst deine Termine in BaxOS, das Assistenz-Team pflegt sie für dich. Jede Änderung durch ein Team legt BaxOS dir vorher im Master vor. Zeitzone: ${st.tz}.`}
      state={<span className={st.google ? 'chip ok' : st.ics ? 'chip state-wartet' : 'chip'}>{state}</span>}
      status={
        (working || error) && (
          <>
            {working && (
              <p className="muted notice" role="status">
                <span className="dot live" aria-hidden="true" />
                Warte auf die Anmeldung im Browser, höchstens 5 Minuten
              </p>
            )}
            {error && (
              <p className="error-text" role="alert">
                {error}
              </p>
            )}
          </>
        )
      }
    >
      <Secret name="GCAL_ICS_URL" label="iCal-Adresse" tip="Reicht zum Lesen. Sie ist geheim: wer sie kennt, sieht deine Termine." set={st.ics} onChange={load} />
      <Secret name="GOOGLE_CLIENT_ID" label="Client-ID" set={st.client} onChange={load} />
      <Secret name="GOOGLE_CLIENT_SECRET" label="Client-Secret" set={st.client} onChange={load} />
      <div className="secret">
        <span className="field-label">Anmeldung</span>
        {st.google ? (
          <>
            <span className="chip ok">mit Google verbunden</span>
            <button className="btn" onClick={() => void window.bax.calendarDisconnect().then(load)}>
              Trennen
            </button>
          </>
        ) : (
          <>
            <button className="btn" disabled={!st.client || working} onClick={connect} aria-describedby={st.client ? undefined : 'gcal-need'}>
              Mit Google verbinden
            </button>
            {!st.client && (
              <span className="conn-hint" id="gcal-need">
                Erst Client-ID und Client-Secret eintragen
              </span>
            )}
          </>
        )}
      </div>
      <Disclosure className="guide" summary="Schritt für Schritt einrichten">
        <ol>
          {GUIDE.map(([t, d]) => (
            <li key={t}>
              <strong>{t}</strong>
              <span>{d}</span>
            </li>
          ))}
        </ol>
      </Disclosure>
    </ConnRow>
  )
}

function Accounts({ accounts, onChange, onJump }: { accounts: AccountInfo[]; onChange: () => void; onJump: (id: string) => void }): React.JSX.Element {
  const chrome = accounts[0]?.chrome ?? false
  return (
    <ConnRow
      id="konten"
      title="Konten"
      tip="Die Teams bedienen diese Konten über die Chrome-Erweiterung in deinem angemeldeten Browser, ohne gespeicherte Passwörter. Vor jedem Veröffentlichen, Senden, Löschen oder Kaufen fragen sie dich im Master."
      state={<span className={chrome ? 'chip ok' : 'chip state-wartet'}>{chrome ? 'Chrome an' : 'Chrome aus'}</span>}
      status={
        !chrome && (
          <p className="notice" role="note">
            <span className="dot" aria-hidden="true" style={{ background: 'var(--warn)' }} />
            <span className="grow">Wirken erst mit der Chrome-Erweiterung.</span>
            <button className="btn" onClick={() => onJump('chrome')}>
              Zur Chrome-Erweiterung
            </button>
          </p>
        )
      }
    >
      <ul className="rows" aria-label="Konten">
        {accounts.map((a) => (
          <AccountRow key={a.id} a={a} onChange={onChange} />
        ))}
      </ul>
    </ConnRow>
  )
}

function AccountRow({ a, onChange }: { a: AccountInfo; onChange: () => void }): React.JSX.Element {
  const [handle, setHandle] = useState(a.handle)
  useEffect(() => setHandle(a.handle), [a.handle])
  const update = (patch: Parameters<typeof window.bax.updateAccount>[1]): void => void window.bax.updateAccount(a.id, patch).then(onChange)
  const state = !a.enabled ? 'aus' : !a.chrome ? 'wirkt nicht' : a.teams.length ? 'aktiv' : 'kein Team'
  const id = `acc-${a.id}`
  return (
    <li className="row-item">
      <div className="conn-head">
        <h3 className="grow">{a.label}</h3>
        <span className={a.enabled && a.chrome && a.teams.length ? 'chip ok' : a.enabled ? 'chip state-wartet' : 'chip'}>{state}</span>
        <Tip text={a.enabled ? 'Ausschalten' : 'Einschalten'}>
          <button className="switch" role="switch" aria-checked={a.enabled} aria-label={a.label} onClick={() => update({ enabled: !a.enabled })} />
        </Tip>
      </div>
      <div className="secret">
        <label htmlFor={id}>{a.id === 'chatgpt' || a.id === 'gemini' ? 'Adresse' : 'Profilname'}</label>
        <input id={id} autoComplete="off" spellCheck={false} placeholder={a.id === 'chatgpt' ? 'chatgpt.com' : a.id === 'gemini' ? 'gemini.google.com' : a.id === 'youtube' ? '@kanal' : '@profil'} value={handle} onChange={(e) => setHandle(e.target.value)} onBlur={() => handle !== a.handle && update({ handle })} />
      </div>
      <TeamPills label={`Teams für ${a.label}`} teams={a.teams} onToggle={(t) => update({ teams: toggled(a.teams, t) })} />
    </li>
  )
}

function ImageSettings({ img, ready, onChange, onJump }: { img: ImageStatus; ready: boolean; onChange: () => void; onJump: (id: string) => void }): React.JSX.Element {
  const [limit, setLimit] = useState(String(img.dailyLimit))
  const set = (patch: Parameters<typeof window.bax.setImageSettings>[0]): void => void window.bax.setImageSettings(patch).then(onChange)
  return (
    <ConnRow
      id="bilder"
      title="Bildgenerierung"
      tip="Ergebnisse landen in den Medien."
      state={
        <>
          <span className="muted">
            heute <span className="num">{img.usedToday}</span> von <span className="num">{img.dailyLimit}</span>
          </span>
          <span className={ready ? 'chip ok' : 'chip state-wartet'}>{ready ? IMAGE_PROVIDERS[img.provider] : 'nicht bereit'}</span>
        </>
      }
    >
      <div className="segment self-start wrap" role="group" aria-label="Anbieter">
        {(Object.keys(IMAGE_PROVIDERS) as ImageProviderId[]).map((id) => {
          const blocker = id === 'chatgpt-browser' || id === 'gemini-browser' ? img.browser[id] : ''
          return (
            <button key={id} aria-pressed={img.provider === id} disabled={!!blocker && img.provider !== id} onClick={() => set({ provider: id })}>
              {IMAGE_PROVIDERS[id]}
            </button>
          )
        })}
      </div>
      {img.provider === 'chatgpt' && (
        <>
          <p className="card-text">Einmalig im Terminal „codex login“ mit deinem ChatGPT-Konto ausführen.</p>
          <div className="secret">
            <span className="field-label with-tip">
              Codex-CLI
              <InfoTip label="Hinweis zur Codex-CLI" text="Nutzt das Bildkontingent deines ChatGPT-Abos über die Codex-CLI von OpenAI, ohne Kosten pro Bild." />
            </span>
            <span className={img.codexInstalled ? 'chip ok' : 'chip state-wartet'}>{img.codexInstalled ? 'gefunden' : 'nicht gefunden'}</span>
          </div>
        </>
      )}
      {img.provider === 'openai' && (
        <>
          <p className="card-text">Kostet pro Bild, abgerechnet über dein OpenAI-Konto.</p>
          <Secret name="OPENAI_API_KEY" label="API-Schlüssel" tip={`Bild-API von OpenAI, Modell ${img.openaiModel}.`} set={img.openaiKey} onChange={onChange} />
        </>
      )}
      {img.provider === 'gemini' && (
        <>
          <p className="card-text">Kostet pro Bild, abgerechnet über dein Google-Konto.</p>
          <Secret name="GEMINI_API_KEY" label="API-Schlüssel" tip={`Schlüssel aus dem Google AI Studio, Modell ${img.geminiModel}.`} set={img.geminiKey} onChange={onChange} />
        </>
      )}
      {(img.provider === 'chatgpt-browser' || img.provider === 'gemini-browser') && (
        <p className="card-text">
          Das Design-Team erzeugt die Bilder in deinem angemeldeten Chrome, über dein Abo. Das dauert länger.
          {img.browser[img.provider] ? ` ${img.browser[img.provider]}` : ''}
        </p>
      )}
      {(['chatgpt-browser', 'gemini-browser'] as const).map((id) =>
        img.browser[id] && img.provider !== id ? (
          <p key={id} className="muted conn-dep">
            <span className="grow">
              {IMAGE_PROVIDERS[id]} braucht die Chrome-Erweiterung und das {id === 'chatgpt-browser' ? 'ChatGPT' : 'Gemini'}-Konto.
            </span>
            <button className="btn compact" onClick={() => onJump('chrome')}>
              Chrome-Erweiterung
            </button>
            <button className="btn compact" onClick={() => onJump('konten')}>
              Konten
            </button>
          </p>
        ) : null
      )}
      <div className="secret">
        <label htmlFor="img-limit">Tageslimit</label>
        <input id="img-limit" className="num" type="number" min={1} max={500} value={limit} onChange={(e) => setLimit(e.target.value)} onBlur={() => Number(limit) > 0 && set({ dailyLimit: Number(limit) })} />
        <span className="muted">Bilder pro Tag</span>
      </div>
      <div className="secret">
        <span className="field-label" id="img-agents">
          Teams
        </span>
        <button className="switch" role="switch" aria-checked={img.agentsMayGenerate} aria-labelledby="img-agents img-agents-text" onClick={() => set({ agentsMayGenerate: !img.agentsMayGenerate })} />
        <span className="muted" id="img-agents-text">
          dürfen selbst Bilder erzeugen
        </span>
      </div>
    </ConnRow>
  )
}

const ROLE_TEXT: { id: keyof RoleModels; label: string; text: string }[] = [
  { id: 'orchestrator', label: 'Plan', text: 'Zerlegt den Auftrag, legt fest, was geprüft wird, und wählt die Größe der Aufgabe.' },
  { id: 'executorDefault', label: 'Ausführung', text: 'Erledigt die meisten Aufgaben.' },
  { id: 'executorHeavy', label: 'Schwere Ausführung', text: 'Für große oder schwierige Aufgaben, wenn der Plan es so festlegt oder du „Stark“ wählst. Auch der Kritiker für Bilder und Videos.' },
  { id: 'analyzer', label: 'Prüfung', text: 'Prüft das Ergebnis gegen die Punkte aus dem Plan.' },
  { id: 'critic', label: 'Kritik', text: 'Sieht das Ergebnis aus eigenen Blickwinkeln an und findet, was die Prüfung übersieht.' }
]

/** Modelle der Rollen: Kurznamen des SDK oder eine volle Kennung. */
function RoleModelsCard(): React.JSX.Element {
  const [models, setModels] = useState<RoleModels | null>(null)
  const [draft, setDraft] = useState<Partial<RoleModels>>({})
  const [msg, setMsg] = useState<Partial<Record<keyof RoleModels, string>>>({})
  const load = useCallback(() => void window.bax.roleModels().then(setModels), [])
  useEffect(load, [load])
  return (
    <ConnRow id="modelle" defaultOpen title="Rollen und Modelle" tip="Jede Aufgabe läuft durch dieselben Rollen. Hier legst du fest, welches Claude-Modell welche Rolle übernimmt. Die Voreinstellung passt für fast alles.">
      <datalist id="model-aliases">
        {MODEL_ALIASES.map((m) => (
          <option key={m} value={m} />
        ))}
      </datalist>
      {models &&
        ROLE_TEXT.map((r) => {
          const value = draft[r.id] ?? models[r.id]
          const bad = !validModel(value)
          return (
            <form
              key={r.id}
              className="secret role-row"
              onSubmit={(e) => {
                e.preventDefault()
                if (bad) return
                void window.bax.setRoleModel(r.id, value).then((err) => {
                  setMsg({ ...msg, [r.id]: err || 'Übernommen' })
                  if (!err) {
                    setDraft({ ...draft, [r.id]: undefined })
                    load()
                  }
                })
              }}
            >
              <span className="field-label with-tip">
                <label htmlFor={`model-${r.id}`}>{r.label}</label>
                <InfoTip text={r.text} label={`Hinweis zur Rolle ${r.label}`} />
              </span>
              <input id={`model-${r.id}`} className="mono num-model" list="model-aliases" autoComplete="off" spellCheck={false} value={value} aria-invalid={bad} aria-describedby={`model-${r.id}-text`} onChange={(e) => setDraft({ ...draft, [r.id]: e.target.value })} />
              <button className="btn" type="submit" disabled={bad || value === models[r.id]}>
                Übernehmen
              </button>
              <span className="muted grow" id={`model-${r.id}-text`}>
                {bad ? 'Erlaubt: fable, opus, sonnet, haiku oder eine Kennung wie claude-sonnet-4-5' : msg[r.id]}
              </span>
            </form>
          )
        })}
    </ConnRow>
  )
}

/** Video: ffmpeg für den Render, ElevenLabs für den Erzähler (videoTool.ts). */
function VideoRow(): React.JSX.Element {
  const [st, setSt] = useState<VideoStatus | null>(null)
  const [voice, setVoice] = useState('')
  const [ff, setFf] = useState('')
  const [msg, setMsg] = useState('')
  const load = useCallback(
    () =>
      void window.bax.videoStatus().then((x) => {
        setSt(x)
        setVoice(x.voice)
        setFf(x.configuredFfmpeg)
      }),
    []
  )
  useEffect(load, [load])
  const save = (patch: { voice?: string; ffmpeg?: string }): void =>
    void window.bax.videoSet(patch).then((r) => {
      if (typeof r === 'string') return setMsg(r)
      setMsg('Gespeichert')
      setSt(r)
    })
  const ready = !!st?.ffmpeg
  return (
    <ConnRow
      id="video"
      title="Video"
      tip="Das Content-Team schreibt ein Drehbuch nach festem Schema, BaxOS rendert daraus die MP4 mit Untertiteln und legt sie in den Medien ab. ffmpeg findet BaxOS in deinen Brag-Werkzeugen (~/.brag-tools) oder im PATH. Ohne ElevenLabs-Schlüssel entsteht das Video ohne Erzähler. Der Schlüssel bleibt in BaxOS und geht an keinen Agenten."
      state={<span className={ready ? 'chip ok' : 'chip state-wartet'}>{ready ? (st?.key ? 'bereit' : 'ohne Erzähler') : 'ffmpeg fehlt'}</span>}
    >
      <div className="secret">
        <span className="field-label">ffmpeg</span>
        <span className={ready ? 'chip ok' : 'chip'}>{st?.ffmpeg ? 'gefunden' : 'nicht gefunden'}</span>
        {st?.ffmpeg && <span className="muted mono">{st.ffmpeg}</span>}
      </div>
      <form
        className="secret"
        onSubmit={(e) => {
          e.preventDefault()
          save({ ffmpeg: ff })
        }}
      >
        <label htmlFor="video-ffmpeg">Pfad zu ffmpeg (optional)</label>
        <input id="video-ffmpeg" className="mono" autoComplete="off" spellCheck={false} value={ff} onChange={(e) => setFf(e.target.value)} />
        <button className="btn" type="submit" disabled={ff.trim() === (st?.configuredFfmpeg ?? '')}>
          Übernehmen
        </button>
      </form>
      <Secret name="ELEVENLABS_API_KEY" label="ElevenLabs-Schlüssel" tip="ElevenLabs, Profil, API Keys. Rechte: Text to Speech, Sound Effects und Music (für Erzähler, Geräusche und Musik)." set={!!st?.key} onChange={load} />
      <form
        className="secret"
        onSubmit={(e) => {
          e.preventDefault()
          save({ voice })
        }}
      >
        <label htmlFor="video-voice">Stimmen-ID</label>
        <input id="video-voice" className="mono" autoComplete="off" spellCheck={false} value={voice} onChange={(e) => setVoice(e.target.value)} />
        <button className="btn" type="submit" disabled={!voice.trim() || voice.trim() === st?.voice}>
          Übernehmen
        </button>
      </form>
      {msg && <span className="muted" role="status">{msg}</span>}
    </ConnRow>
  )
}

/** Blendkit: Häuser, Bäume, Möbel und Materialien für das 3D-Team. Ohne Schlüssel die kostenlosen, mit Full-Plan alle. */
function BlendkitRow(): React.JSX.Element {
  const [set, setSet] = useState(false)
  const load = useCallback(() => void window.bax.blendkitSet().then(setSet), [])
  useEffect(load, [load])
  return (
    <ConnRow
      id="blendkit"
      title="Blendkit"
      tip="Fertige 3D-Bauteile für das 3D-Team: Häuser, Bäume, Autos, Möbel und Materialien wie Schnee oder Dachziegel (blendkit.com, früher BlenderKit). Ohne Schlüssel nutzt BaxOS die kostenlosen Bauteile. Mit dem API-Schlüssel eines Full-Plans alle (Blendkit, Profil, API Key); mit dem Schlüssel eines kostenlosen Kontos bleiben es die kostenlosen. Erlaubt sind Bilder und Videos, auch für Werbung. Die Bauteile selbst gibt BaxOS nicht als 3D-Datei weiter."
      state={<span className="chip ok">{set ? 'mit Schlüssel' : 'kostenlose Bauteile'}</span>}
    >
      <Secret name="BLENDKIT_API_KEY" label="API-Schlüssel" tip="Nur für den Full-Plan nötig. Der Schlüssel bleibt in BaxOS und geht an keinen Agenten." set={set} onChange={load} />
    </ConnRow>
  )
}

/** Figma: Links ins Board einfügen, BaxOS holt die Frames als Bilder. Kit-Dateien liefern Bauteile für die Teams. */
function FigmaRow(): React.JSX.Element {
  const [set, setSet] = useState(false)
  const [libs, setLibs] = useState<{ name: string; key: string; anzahl: number | null }[]>([])
  const [link, setLink] = useState('')
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [sure, setSure] = useState('')
  const load = useCallback(() => {
    void window.bax.figmaSet().then(setSet)
    void window.bax.figmaBibliotheken().then(setLibs)
  }, [])
  useEffect(load, [load])
  const add = (e: React.FormEvent): void => {
    e.preventDefault()
    setBusy(true)
    setMsg(null)
    void window.bax
      .figmaBibliothekAdd(link)
      .then((r) => {
        setMsg(r)
        if (r.ok) {
          setLink('')
          load()
        }
      })
      .finally(() => setBusy(false))
  }
  const remove = (key: string): void => {
    if (sure !== key) return setSure(key)
    void window.bax.figmaBibliothekRemove(key).then(() => {
      setSure('')
      load()
    })
  }
  return (
    <ConnRow
      id="figma"
      title="Figma"
      tip="Füge im Board einen Figma-Link ein (Rechtsklick auf einen Frame, „Link zur Auswahl kopieren“). BaxOS holt den Frame als Bild, du kannst ihn im Canvas weiterverwenden. Token: Figma, Einstellungen, Sicherheit, Persönliche Zugriffstoken, nur Lesezugriff auf Dateien. Das Token bleibt in BaxOS und geht an keinen Agenten."
      state={<span className={set ? 'chip ok' : 'chip state-wartet'}>{set ? 'verbunden' : 'Token fehlt'}</span>}
    >
      <Secret name="FIGMA_TOKEN" label="Token" set={set} onChange={load} />
      {libs.map((l) => (
        <div className="secret" key={l.key}>
          <span className="field-label">Kit-Datei</span>
          <span className="grow ellipsis" title={l.name}>
            {l.name}
          </span>
          <span className={l.anzahl ? 'chip ok' : 'chip'}>{l.anzahl === null ? 'noch nicht gelesen' : `${l.anzahl} Bauteile`}</span>
          <button className="btn" type="button" onClick={() => remove(l.key)} onBlur={() => setSure('')}>
            {sure === l.key ? 'Wirklich entfernen?' : 'Entfernen'}
          </button>
        </div>
      ))}
      <form className="secret" onSubmit={add} aria-label="Kit-Datei hinzufügen">
        <span className="field-label with-tip">
          <label htmlFor="figma-kit">{libs.length ? 'Weitere Kit-Datei' : 'Kit-Datei'}</label>
          <InfoTip text="Eine Figma-Datei mit Bauteilen, etwa deine Kopie des iOS-UI-Kits (in der Community „Open in Figma“). Die Teams holen daraus iPhone-Rahmen, Statusleiste, Mitteilungen und mehr unverändert." label="Hinweis zur Kit-Datei" />
        </span>
        <input id="figma-kit" type="url" className="mono" autoComplete="off" spellCheck={false} placeholder="https://www.figma.com/design/…" value={link} onChange={(e) => setLink(e.target.value)} />
        <button className="btn" type="submit" disabled={busy || !set || !link.trim()}>
          {busy ? 'Liest Datei …' : 'Hinzufügen'}
        </button>
        {msg && (
          <span className={msg.ok ? 'muted' : 'error-text full'} role={msg.ok ? 'status' : 'alert'}>
            {msg.text}
          </span>
        )}
      </form>
    </ConnRow>
  )
}

/**
 * Anleitung zum Token für Instagram. Einfachster Weg: Instagram Login (Token beginnt mit IG, keine Facebook-Seite
 * nötig). Der Facebook-Login-Weg mit Seite (Token beginnt mit EAA) geht weiter.
 */
const META_SCHRITTE: [string, string][] = [
  ['Konto vorbereiten', 'Stell dein Instagram-Konto in der App auf ein professionelles Konto um (Business oder Creator).'],
  ['Meta-App anlegen', 'Auf developers.facebook.com eine App anlegen und den Anwendungsfall „Instagram API“ (Inhalte verwalten und veröffentlichen) wählen.'],
  ['Token erzeugen', `In der App unter „API-Einrichtung mit Instagram-Login“ dein Instagram-Konto hinzufügen und „Token generieren“ klicken. Das Token beginnt mit IG und hat die Rechte ${META_RECHTE_IG.join(', ')}. Es hält etwa 60 Tage.`],
  ['Einfügen und verbinden', `Token hier einfügen. Ein Token aus dem Facebook Login (beginnt mit EAA, Instagram mit einer Facebook-Seite verknüpft, Rechte ${META_RECHTE.join(', ')}) geht ebenfalls.`]
]

/** META: Instagram (Meta). Token geht nur hinein; BaxOS zeigt nur, ob und als wer es verbunden ist. */
function InstagramRow(): React.JSX.Element {
  const [st, setSt] = useState<MetaStatus | null>(null)
  const [token, setToken] = useState('')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [sure, setSure] = useState(false)
  const load = useCallback(() => void window.bax.metaStatus().then(setSt), [])
  useEffect(() => {
    load()
    return window.bax.onMetaChanged(load)
  }, [load])
  const verbinden = (e: React.FormEvent): void => {
    e.preventDefault()
    if (!token.trim()) return
    setBusy(true)
    setMsg(null)
    void window.bax
      .metaVerbinden(token)
      .then((r) => {
        setSt(r)
        setMsg(r.fehler ? { ok: r.verbunden, text: r.fehler } : { ok: true, text: 'Verbunden' })
        if (r.verbunden) setToken('')
      })
      .finally(() => setBusy(false))
  }
  const trennen = (): void => {
    if (!sure) return setSure(true)
    void window.bax.metaTrennen().then((r) => {
      setSt(r)
      setSure(false)
      setMsg({ ok: true, text: 'Getrennt. Geplante Posts sind abgebrochen.' })
    })
  }
  const name = st?.konto ? (st.konto.username ? `@${st.konto.username}` : st.konto.igUserId) : ''
  return (
    <ConnRow
      id="instagram"
      title="Instagram (Meta)"
      tip="BaxOS postet direkt über die Graph API von Meta. Gepostet wird nur, wenn du im Studio auf Posten klickst oder einen Termin planst. Kein Agent kann posten. Das Token bleibt verschlüsselt in BaxOS und geht an keinen Agenten."
      state={<span className={st?.verbunden ? 'chip ok' : 'chip state-wartet'}>{st?.verbunden ? `verbunden als ${name}` : 'nicht verbunden'}</span>}
      status={
        st?.fehler && !msg ? (
          <span className="error-text" role="alert">
            {st.fehler}
          </span>
        ) : st?.verbunden && st.limit ? (
          <span className="muted">
            <span className="num">{st.limit.genutzt}</span> von <span className="num">{st.limit.max}</span> Posts in 24 Stunden
          </span>
        ) : undefined
      }
    >
      <form className="secret" onSubmit={verbinden} aria-label="Instagram verbinden">
        <span className="field-label with-tip">
          <label htmlFor="meta-token">Token</label>
          <InfoTip text="Langlebiges Nutzer- oder Seiten-Token mit Zugriff auf dein Instagram-Konto. Ein neues ersetzt das alte." label="Hinweis zum Token" />
        </span>
        <input id="meta-token" type="password" className="mono" autoComplete="off" spellCheck={false} placeholder={st?.verbunden ? '••••••••' : 'EAAG…'} value={token} onChange={(e) => setToken(e.target.value)} />
        <button className="btn" type="submit" disabled={busy || !token.trim()}>
          {busy ? 'Prüft …' : 'Verbinden'}
        </button>
        {st?.konto && (
          <button className="btn" type="button" onClick={trennen} onBlur={() => setSure(false)}>
            {sure ? 'Wirklich trennen?' : 'Trennen'}
          </button>
        )}
        {msg && (
          <span className={msg.ok ? 'muted' : 'error-text full'} role={msg.ok ? 'status' : 'alert'}>
            {msg.text}
          </span>
        )}
      </form>
      {st?.konto?.seite && (
        <div className="secret">
          <span className="field-label">Facebook-Seite</span>
          <span className="grow ellipsis">{st.konto.seite}</span>
        </div>
      )}
      <Disclosure className="guide" summary="So bekommst du das Token">
        <ol>
          {META_SCHRITTE.map(([t, d]) => (
            <li key={t}>
              <strong>{t}</strong>
              <span>{d}</span>
            </li>
          ))}
        </ol>
      </Disclosure>
    </ConnRow>
  )
}

/** POSTING-DIENST: Schritte, bis Upload-Post für BaxOS posten kann. */
const UP_SCHRITTE: [string, string][] = [
  ['Konto anlegen', 'Auf upload-post.com ein Konto anlegen.'],
  ['Profil anlegen', 'Unter Manage Users ein Profil anlegen, etwa „baxos“. Ein Profil bündelt deine Konten.'],
  ['Konten verbinden', 'Im Profil TikTok, Instagram, YouTube und Facebook anklicken und bei jeder Plattform anmelden.'],
  ['API-Schlüssel erzeugen', 'Unter API Keys einen neuen Schlüssel erzeugen und kopieren.'],
  ['Einfügen und verbinden', 'Schlüssel hier einfügen. Bei mehreren Profilen wählst du danach eins aus.']
]

/** POSTING-DIENST: Upload-Post. Der Schlüssel geht nur hinein; BaxOS zeigt Profil und verbundene Konten. */
function UploadPostRow(): React.JSX.Element {
  const [st, setSt] = useState<UpStatus | null>(null)
  const [key, setKey] = useState('')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [sure, setSure] = useState(false)
  const load = useCallback(() => void window.bax.upStatus().then(setSt), [])
  useEffect(() => {
    load()
    return window.bax.onUpChanged(load)
  }, [load])
  const verbinden = (e: React.FormEvent): void => {
    e.preventDefault()
    if (!key.trim()) return
    setBusy(true)
    setMsg(null)
    void window.bax
      .upVerbinden(key)
      .then((r) => {
        setSt(r)
        setMsg(r.fehler ? { ok: r.verbunden, text: r.fehler } : { ok: true, text: 'Verbunden' })
        if (r.verbunden) setKey('')
      })
      .finally(() => setBusy(false))
  }
  const profil = (p: string): void => {
    setMsg(null)
    void window.bax.upProfil(p).then((r) => {
      setSt(r)
      if (r.fehler) setMsg({ ok: false, text: r.fehler })
    })
  }
  const trennen = (): void => {
    if (!sure) return setSure(true)
    setBusy(true)
    void window.bax
      .upTrennen()
      .then((r) => {
        setSt(r)
        setSure(false)
        setMsg({ ok: true, text: 'Getrennt. Geplante Posts sind bei Upload-Post abgebrochen.' })
      })
      .finally(() => setBusy(false))
  }
  const konten = st?.konten ?? {}
  const anzahl = UP_PLATTFORMEN.filter((p) => konten[p]).length
  const frei = istFreiTarif(st?.plan)
  return (
    <ConnRow
      id="upload-post"
      title="Posting-Dienst (Upload-Post)"
      tip="BaxOS schickt das Video einmal an Upload-Post, der Dienst postet es auf alle gewählten Plattformen. Geplante Posts liegen bei Upload-Post und gehen auch raus, wenn BaxOS aus ist. Gepostet wird nur auf deinen Klick im Studio. Kein Agent kann posten. Der API-Schlüssel bleibt verschlüsselt in BaxOS und geht an keinen Agenten."
      state={<span className={st?.verbunden && st.profil ? 'chip ok' : 'chip state-wartet'}>{st?.verbunden ? (st.profil ? `${st.profil}, ${anzahl} ${anzahl === 1 ? 'Konto' : 'Konten'}` : 'Profil wählen') : 'nicht verbunden'}</span>}
      status={
        st?.fehler && !msg ? (
          <span className="error-text" role="alert">
            {st.fehler}
          </span>
        ) : st?.verbunden && st.nutzung ? (
          <span className="muted">
            {st.nutzung.max === null ? (
              <>
                <span className="num">{st.nutzung.genutzt}</span> Uploads, Tarif ohne Grenze
              </>
            ) : (
              <>
                <span className="num">{st.nutzung.genutzt}</span> von <span className="num">{st.nutzung.max}</span> Uploads in 30 Tagen
              </>
            )}
            {st.plan ? ` · Tarif ${frei ? 'kostenlos' : st.plan}` : ''}
          </span>
        ) : undefined
      }
    >
      <form className="secret" onSubmit={verbinden} aria-label="Posting-Dienst verbinden">
        <span className="field-label with-tip">
          <label htmlFor="up-key">API-Schlüssel</label>
          <InfoTip text="Von app.upload-post.com unter API Keys. Ein neuer Schlüssel ersetzt den alten." label="Hinweis zum API-Schlüssel" />
        </span>
        <input id="up-key" type="password" className="mono" autoComplete="off" spellCheck={false} placeholder={st?.verbunden ? '••••••••' : 'Schlüssel einfügen'} value={key} onChange={(e) => setKey(e.target.value)} />
        <button className="btn" type="submit" disabled={busy || !key.trim()}>
          {busy ? 'Prüft …' : 'Verbinden'}
        </button>
        {(st?.verbunden || !!st?.profile?.length) && (
          <button className="btn" type="button" onClick={trennen} onBlur={() => setSure(false)} disabled={busy}>
            {sure ? 'Wirklich trennen?' : 'Trennen'}
          </button>
        )}
        {msg && (
          <span className={msg.ok ? 'muted' : 'error-text full'} role={msg.ok ? 'status' : 'alert'}>
            {msg.text}
          </span>
        )}
      </form>
      {st?.verbunden && (st.profile?.length ?? 0) > 1 && (
        <div className="secret">
          <span className="field-label">Profil</span>
          <Select label="Profil bei Upload-Post" value={st.profil ?? ''} placeholder="Profil wählen" onChange={profil} options={(st.profile ?? []).map((p) => ({ value: p, label: p }))} />
        </div>
      )}
      {st?.verbunden && st.profil && (
        <ul className="rows" aria-label="Verbundene Konten">
          {UP_PLATTFORMEN.map((p) => (
            <li key={p} className="prog-row">
              <span className="prog-name">{UP_NAME[p]}</span>
              <span className={konten[p] ? 'chip ok' : 'chip'}>{konten[p] ?? 'nicht verbunden'}</span>
              {p === 'tiktok' && frei && <InfoTip text={UP_TARIF_HINWEIS} label="Hinweis zu TikTok" />}
            </li>
          ))}
        </ul>
      )}
      <Disclosure className="guide" summary="So richtest du Upload-Post ein">
        <ol>
          {UP_SCHRITTE.map(([t, d]) => (
            <li key={t}>
              <strong>{t}</strong>
              <span>{d}</span>
            </li>
          ))}
        </ol>
        <p className="muted">{UP_TARIF_HINWEIS} Instagram, YouTube und Facebook gehen auch kostenlos.</p>
      </Disclosure>
    </ConnRow>
  )
}
