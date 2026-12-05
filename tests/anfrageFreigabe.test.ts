import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { AnfrageFreigaben, AUSSEN_MS, AUSSEN_SCHRITTE, AussenFreigaben, aussenArten, browserSchritte, browserStufen, browserText, schwersterSchritt, sonderBefehl, sonderBrowser, sonderDienst, type Sonder, TOKEN_SCHWELLE_STANDARD, tokenBis, tokenFragt, tokenSchwelle, type TokenStand } from '../src/main/anfrageFreigabe'
import { BROWSER_REGEL, executorSystem } from '../src/main/prompts'
import { TEAMS } from '../src/shared/types'
import { BUDGET } from '../src/main/pipeline'
import type { Roots } from '../src/main/policy'
import { loadSettings, saveSettings } from '../src/main/settings'
import { PLAN, PLAN_L, PLAN_M, PASS, setup, team } from './pipelineSetup'

const home = mkdtempSync(join(tmpdir(), 'baxos-anfrage-'))
const project = join(home, 'BaxOS', 'projects', 'app')
for (const d of [project, join(project, 'src'), join(home, 'other')]) mkdirSync(d, { recursive: true })
writeFileSync(join(project, 'a.txt'), 'x')
const roots: Roots = { cwd: project, read: [project], write: [project], home }
const b = (c: string): string | null => sonderBefehl(c, roots)

describe('Freigabe pro Anfrage', () => {
  it('gilt für die Aufgabe und ihre Aufträge, nicht für andere, und endet mit ihr', () => {
    const f = new AnfrageFreigaben((id) => (id === 'kind' ? 'eltern' : undefined))
    expect(f.gilt('eltern')).toBe(false)
    f.erteilen('eltern')
    expect([f.gilt('eltern'), f.gilt('kind'), f.gilt('andere'), f.gilt(undefined)]).toEqual([true, true, false, false])
    // Ein fertiger Auftrag nimmt der Anfrage nichts weg.
    f.beenden('kind')
    expect(f.gilt('eltern')).toBe(true)
    f.beenden('eltern')
    expect([f.gilt('eltern'), f.gilt('kind')]).toEqual([false, false])
  })
  it('im Auftrag erteilt gilt sie für die ganze Anfrage', () => {
    const f = new AnfrageFreigaben((id) => (id === 'kind' ? 'eltern' : undefined))
    f.erteilen('kind')
    f.erteilen(undefined)
    expect(f.gilt('eltern')).toBe(true)
  })
})

describe('Befehle', () => {
  it('Arbeitsschritte sind durch die Anfrage gedeckt', () => {
    for (const c of ['npm run build', 'npm test', 'npx vitest run', 'npx tsc --noEmit', 'cp a.txt b.txt', 'mv a.txt src/b.txt', 'git merge main', 'cd src && npx vitest run', 'npm test > out.txt']) expect(b(c), c).toBeNull()
  })
  it('Veröffentlichen verlangt eine eigene Freigabe', () => {
    for (const c of ['git push', 'git push origin main', 'gh pr create', 'gh release create v1', 'npm publish', 'firebase deploy --only hosting', 'gcloud run deploy x', 'curl -X POST https://example.com', 'npm run deploy', 'npm run release', 'npm test && git push', 'scp a.txt host:']) expect(b(c), c).toBe('veroeffentlichen')
  })
  it('Löschen verlangt eine eigene Freigabe', () => {
    for (const c of ['rm a.txt', 'rm -rf src', 'git reset --hard', 'git clean -fd', 'git branch -D x', 'npm run clean', 'npm test && rm a.txt']) expect(b(c), c).toBe('loeschen')
  })
  it('Unklares ist nie gedeckt', () => {
    for (const c of ['bash -c "ls"', 'node -e "x()"', 'echo $(whoami)', 'npx --yes unbekannt', 'cp a.txt ../../../other/b.txt', 'npm install left-pad', 'npx tsx -e "x"', '', 'npm test > ../../../other/x.txt']) expect(b(c), c).not.toBeNull()
  })
  it('ohne Projekt oder ohne Schreibrecht ist nichts gedeckt', () => {
    expect(sonderBefehl('npm test', null)).not.toBeNull()
    expect(sonderBefehl('npm test', { ...roots, write: [] })).not.toBeNull()
  })
})

describe('Browser', () => {
  const klick = (s?: string): string | null => sonderBrowser('computer', { action: 'left_click', coordinate: [1, 2], ...(s === undefined ? {} : { action_summary: s }) })
  it('Ansehen, Navigieren und beschriebene Klicks sind gedeckt', () => {
    expect(sonderBrowser('navigate', { url: 'https://example.com' })).toBeNull()
    expect(sonderBrowser('computer', { action: 'screenshot' })).toBeNull()
    expect(klick('Öffnet das Filter-Menü')).toBeNull()
    expect(sonderBrowser('browser_batch', { actions: [{ name: 'mcp__claude-in-chrome__navigate', input: { url: 'example.com' } }, { name: 'computer', input: { action: 'screenshot' } }] })).toBeNull()
  })
  it('Veröffentlichen, Löschen und Unklares nicht', () => {
    expect(klick('Veröffentlicht das Reel')).toBe('veroeffentlichen')
    expect(klick('Sends the reply')).toBe('veroeffentlichen')
    expect(klick('Löscht den Beitrag')).toBe('loeschen')
    expect(klick()).toBe('unklar')
    for (const n of ['javascript_tool', 'file_upload', 'upload_image', 'unbekannt']) expect(sonderBrowser(n, {}), n).toBe('unklar')
    // Hochladen ohne Ordner des Laufs: unklar, auch aus einem plausiblen Pfad.
    expect(sonderBrowser('file_upload', { paths: [join(project, 'a.txt')] })).toBe('unklar')
    expect(sonderBrowser('navigate', { url: 'javascript:alert(1)' })).toBe('unklar')
    expect(sonderBrowser('computer', { action: 'key', text: 'ctrl+Enter', action_summary: 'Bestätigt Eingabe' })).toBe('veroeffentlichen')
    expect(sonderBrowser('browser_batch', { actions: [{ name: 'computer', input: { action: 'screenshot' } }, { name: 'javascript_tool', input: {} }] })).toBe('unklar')
    expect(sonderBrowser('browser_batch', { actions: [] })).toBe('unklar')
  })
})

describe('Verbundene Dienste', () => {
  it('Anlegen und Ändern ist gedeckt, der Rest nicht', () => {
    expect(sonderDienst('lexware', 'create_contact', { name: 'A' })).toBeNull()
    expect(sonderDienst('x', 'updateDocument', { title: 'A' })).toBeNull()
    expect(sonderDienst('x', 'delete_contact', {})).toBe('loeschen')
    expect(sonderDienst('slack', 'send_message', {})).toBe('veroeffentlichen')
    expect(sonderDienst('github', 'create_thing', {})).toBe('veroeffentlichen')
    expect(sonderDienst('motion', 'generate_video', {})).toBe('token')
    expect(sonderDienst('x', 'frobnicate', {})).toBe('unklar')
    expect(sonderDienst('x', 'create_secret', {})).toBe('unklar')
    expect(sonderDienst('x', 'update_page', { status: 'published' })).toBe('veroeffentlichen')
    expect(sonderDienst('x', 'update_page', { data: { archived: true } })).toBe('loeschen')
  })
})

describe('Sehr token-intensive Aufgaben', () => {
  const stand = (verbraucht: number, schaetzung = 0): TokenStand => ({ schwelle: TOKEN_SCHWELLE_STANDARD, schaetzung, verbraucht })
  it('Schwelle: Standard 500.000, nur die angebotenen Werte', () => {
    expect(TOKEN_SCHWELLE_STANDARD).toBe(500_000)
    expect(tokenSchwelle(1_000_000)).toBe(1_000_000)
    for (const v of [undefined, 0, -1, 1e9, '200000', null]) expect(tokenSchwelle(v)).toBe(500_000)
  })
  it('fragt ab der Schwelle, danach erst eine Schwelle später', () => {
    expect(tokenFragt(stand(499_999))).toBe(false)
    expect(tokenFragt(stand(500_000))).toBe(true)
    expect(tokenFragt(stand(0, BUDGET.L))).toBe(true)
    expect(tokenFragt(stand(0, BUDGET.M))).toBe(false)
    const bis = tokenBis(stand(500_000))
    expect([tokenFragt(stand(999_999), bis), tokenFragt(stand(1_000_000), bis)]).toEqual([false, true])
  })
  it('Einstellung bleibt gespeichert, Unsinn fällt auf den Standard', () => {
    const f = join(mkdtempSync(join(tmpdir(), 'baxos-set-')), 's.json')
    saveSettings(f, { ...loadSettings(f), tokenSchwelle: 200_000 })
    expect(loadSettings(f).tokenSchwelle).toBe(200_000)
    saveSettings(f, { ...loadSettings(f), tokenSchwelle: 7 })
    expect(loadSettings(f).tokenSchwelle).toBeUndefined()
  })
  const lauf = async (plan: string, antwort: boolean, tokens = 1000, executor = ['Ergebnis']) => {
    const fragen: TokenStand[] = []
    const s = setup({ orchestrator: [plan], executor: [...executor], analyzer: [PASS], critic: ['{"urteil":"Gut.","punkte":[]}'], consolidator: ['{}'] }, tokens, {
      reviewOn: () => false,
      tokenSchwelle: () => TOKEN_SCHWELLE_STANDARD,
      tokenFreigabe: async (_t, x) => {
        fragen.push(x)
        return antwort
      }
    })
    await s.p.start(team, 'Aufgabe')
    return { ...s, fragen }
  }
  it('große Aufgabe fragt vor dem Start, Ja arbeitet weiter', async () => {
    const r = await lauf(PLAN_L(), true)
    expect(r.fragen).toHaveLength(1)
    expect(r.calls.some((c) => c.role === 'executor')).toBe(true)
    expect(r.states).toContain('freigegeben')
  })
  it('Nein verwirft, ohne den Ausführer zu starten', async () => {
    const r = await lauf(PLAN_L(), false)
    expect(r.calls.some((c) => c.role === 'executor')).toBe(false)
    expect(r.states[r.states.length - 1]).toBe('verworfen')
  })
  it('kleine und mittlere Aufgaben fragen nicht', async () => {
    expect((await lauf(PLAN, true)).fragen).toEqual([])
    expect((await lauf(PLAN_M, true)).fragen).toEqual([])
  })
  it('fragt beim echten Verbrauch, auch wenn der Plan klein war', async () => {
    const r = await lauf(PLAN, true, 600_000)
    expect(r.fragen).toEqual([{ schwelle: 500_000, schaetzung: BUDGET.S, verbraucht: 600_000 }])
  })
})

describe('Verdrahtung', () => {
  const src = (f: string): string => readFileSync(join(__dirname, '..', 'src', 'main', f), 'utf8')
  const index = src('index.ts')
  it('Main lässt nur Gedecktes mit freigegebener Anfrage durch, fehlende Einordnung gilt als unklar', () => {
    expect(index).toContain('if (!sonder && anfragen.gilt(taskId))')
    expect(index).toContain("ev.sonder === undefined ? 'unklar' : ev.sonder")
    expect(index).toContain('anfragen.beenden(task.id)')
  })
  it('eine Freigabe mit Inhalt deckt nur Browser-Klicks, nie Befehle oder Dienste; sie endet mit dem Lauf (Review K1, W2)', () => {
    expect(index).toContain("const freigegeben = ev.kind === 'chrome' && ev.stufen ? aussen.nehmen(taskId, ev.stufen) : null")
    const stale = index.slice(index.indexOf('function closeStalePermissions('))
    expect(stale.slice(0, stale.indexOf('\n}\n'))).toContain('if (lauf) aussen.beenden(lauf)')
    expect(index).toContain("if (action === 'approve' && answer?.aussen && pipeline.task(answer.team)?.id === item.taskId) aussen.erteilen(item.taskId, answer.aussen)")
    expect(index).toContain('aussen.beenden(task.id)')
    // Nur ask_approval trägt die Aktion; Termine, Token und Werkzeug-Freigaben nicht.
    expect(index.match(/aussen: aktion/g)).toHaveLength(1)
  })
  it('Termine löschen und ask_approval fragen immer einzeln', () => {
    expect(index).toContain("const einzeln = method === 'calendar_delete'")
    const ask = index.slice(index.indexOf('function askApproval('))
    expect(ask.slice(0, ask.indexOf('\n}\n'))).not.toContain('anfragen')
  })
  it('Stopp trifft die Spuren des Chats und schließt dort eine offene Token-Freigabe', () => {
    const ab = index.slice(index.indexOf("ipcMain.handle('chat:cancel'"))
    const stopp = ab.slice(0, ab.indexOf('\n  })\n'))
    expect(stopp).toContain('busy.of(team).filter((l) => chatOfLane(l) === chatId) : busy.of(team)')
    const schleife = stopp.slice(stopp.indexOf('for (const lane of targets) {'))
    expect(schleife.slice(0, schleife.indexOf('\n    }\n'))).toMatch(/type: 'cancel'[\s\S]*tokenFrageSchliessen\(lane\)/)
  })
  it('der Agent-Prozess ordnet Browser und Dienste mit vollständiger Eingabe ein', () => {
    const worker = src('agentWorker.ts')
    expect(worker).toContain('const stufen = browserStufen(name, input, roots)')
    expect(worker).toContain('sonder: schwersterSchritt(stufen), stufen: stufen.filter((s): s is Sonder => s !== null)')
    expect(worker).toContain('sonder: sonderDienst(server, name, input)')
  })
})

/*
 * BROWSER-KLICKS (2026-12-05): Beim Planen eines Reels in der Meta Business Suite fragte BaxOS bei harmlosen Schritten
 * einzeln (Cookie-Hinweis, Post-Einstellungen, Hochladen aus der Ablage, Bildunterschrift mit Umbruch), während der
 * Klick auf „Planen“ ohne Freigabe durchging.
 */
describe('Browser: was ein Klick auslöst', () => {
  const ablage = join(home, 'BaxOS', 'ablage', 'content')
  mkdirSync(join(ablage, 'advent', 'tag6'), { recursive: true })
  writeFileSync(join(ablage, 'advent', 'tag6', 'tag6_meta.mp4'), 'x')
  writeFileSync(join(ablage, '.env'), 'GEHEIM=1')
  writeFileSync(join(ablage, 'service-account.json'), '{}')
  const lauf: Roots = { cwd: ablage, read: [ablage], write: [ablage], home }
  const klick = (s: string): string | null => sonderBrowser('computer', { action: 'left_click', coordinate: [1, 2], action_summary: s }, lauf)
  const tippt = (text: string, s = 'Types the caption'): string | null => sonderBrowser('computer', { action: 'type', text, action_summary: s }, lauf)
  const taste = (text: string, s?: string): string | null => sonderBrowser('computer', { action: 'key', text, ...(s ? { action_summary: s } : {}) }, lauf)
  const feld = (value: unknown, s?: string): string | null => sonderBrowser('form_input', { ref: 'r1', value, ...(s ? { action_summary: s } : {}) }, lauf)

  it('Meta Business Suite: nur Planen und Veröffentlichen fragen einzeln', () => {
    const gedeckt = [
      'Accepts the cookie banner',
      'Opens the video picker in the reel composer',
      'Clicks the caption field',
      'Opens the post settings',
      'Turns off sharing to Facebook Story',
      'Turns off comments',
      'Switches to scheduling mode',
      'Selects December 6 in the date picker',
      'Sets the schedule time to 18:00',
      'Focuses Facebook hour field',
      'Clicks Next',
      'Confirms the time zone dialog',
      'Opens the planner to verify the scheduled reel',
      'Closes the comment settings panel',
      'Clicks the post type dropdown',
      'Clicks the Upload button',
      'Clicks Save',
      'Wählt die Veröffentlichungszeit',
      'Öffnet die Beitragseinstellungen',
      'Clears the caption field',
      'Cancels the dialog',
      'Types the caption for the post',
      'Opens the share dialog',
      'Opens Publishing Tools',
      'Follows the link to the composer',
      'Clicks Next in order to continue',
      'Opens the trash to check it is empty'
    ]
    for (const s of gedeckt) expect(klick(s), s).toBeNull()
    const raus = [
      'Schedules the Dec 6 reel for 18:00',
      'Clicks the Schedule button',
      'Clicks Publish',
      'Clicks Post',
      'Posts the reel',
      'Clicks Share now',
      'Clicks the share icon',
      'Clicks "Teilen"',
      "Clicks 'Jetzt posten'",
      'Klickt auf Planen',
      'Klickt auf Veröffentlichen',
      'Plant den Beitrag für 18 Uhr',
      'Schickt die Nachricht ab',
      'Confirms the publish dialog',
      'Clicks the Publish menu item',
      'Likes the post',
      'Replies to the comment',
      'Goes live',
      'Submits the form',
      'Sends the reply'
    ]
    for (const s of raus) expect(klick(s), s).toBe('veroeffentlichen')
  })
  it('Kaufen, Zahlen, Buchen, Bestellen und Überweisen fragen (Review K4)', () => {
    for (const s of ["Clicks 'Place order'", 'Places the order', 'Clicks Book now', 'Books the appointment', "Klickt auf 'Jetzt zahlen'", "Klickt auf 'Zahlen'", 'Clicks Release', "Clicks 'Release this version'", 'Confirms the transfer', 'Bestätigt die Überweisung', 'Completes the purchase', "Clicks 'Add to Queue'", 'Clicks Tweet', 'Forwards the email to Anna', "Clicks 'Weiterleiten'", "Clicks 'Überweisen'", 'Clicks OK in the publish dialog']) expect(klick(s), s).toBe('veroeffentlichen')
    for (const s of ['Clicks Sign', 'Unterschreibt den Vertrag', 'Sharing the reel', 'Finalizes the post']) expect(klick(s), s).toBe('veroeffentlichen')
    for (const s of ['Signs in to Meta', 'Turns off commenting', 'Waits for posting to finish', 'Selects the post in the grid']) expect(klick(s), s).toBeNull()
    // Bestätigen ohne bekannten harmlosen Dialog ist unklar.
    expect(klick('Clicks Confirm')).toBe('unklar')
    // Die Zahlen ansehen ist kein Zahlen.
    expect(klick('Liest die Zahlen in Insights')).toBeNull()
  })
  it('natürliche Formulierungen für Posten und Teilen fragen (Review K5)', () => {
    const raus = [
      'Clicks Next, then clicks Post',
      'Clicks Save, then Post',
      'Klickt auf Weiter und dann auf Posten',
      'Types the caption, then posts it',
      'Clicks the heart icon to like the post',
      'Clicks the paper plane icon to share the reel',
      'Clicks the button to post',
      'Clicks `Post`',
      'Clicks the **Post** button',
      'Clicks the blue “Post” button',
      'Klickt auf den Button „Teilen“',
      'Klickt auf die Schaltfläche „Posten“',
      'Klickt auf den blauen Teilen-Button',
      'Clicks the button labeled Post',
      "Clicks the 'Publish' option",
      "Clicks the 'Share' option",
      "Clicks 'Submit details'",
      'Opens the share dialog. Sends it to Anna.',
      'Opens the menu: Share → Send',
      'Closes the dialog by clicking Post'
    ]
    for (const s of raus) expect(klick(s), s).toBe('veroeffentlichen')
    expect(klick('Opens the publish dialog and confirms')).toBe('unklar')
    // Unicode in zerlegter Form (NFD) wird genauso erkannt.
    expect(klick('Klickt auf Veröffentlichen'.normalize('NFD'))).toBe('veroeffentlichen')
    expect(klick('Löscht den Beitrag'.normalize('NFD'))).toBe('loeschen')
  })
  it('Sichtbarkeit „öffentlich“ per Klick fragt (Review W5)', () => {
    for (const s of ['Selects Public', 'Wählt „Öffentlich“', 'Switches visibility to Public', 'Sets the audience to Everyone']) expect(klick(s), s).toBe('veroeffentlichen')
    expect(klick('Opens the public profile')).toBeNull()
  })
  it('jeder Satzteil zählt: „öffnet … und veröffentlicht …“ rutscht nicht durch', () => {
    expect(klick('Opens the composer and publishes the reel')).toBe('veroeffentlichen')
    expect(klick('Clicks Save, then Publish')).toBe('veroeffentlichen')
    expect(klick('Opens the menu und löscht den Entwurf')).toBe('loeschen')
    expect(browserText('Opens the post settings and clicks Next')).toBeNull()
  })
  it('Löschen bleibt Löschen, Felder leeren und Dialoge schließen nicht (Review K9)', () => {
    for (const s of ['Clicks OK in the delete dialog', 'Selects Delete', 'Cancels the subscription', 'Closes the editor without saving', 'Löscht den Beitrag', "Clicks 'Cancel order' in the confirmation dialog", 'Cancels the booking in the dialog', "Clicks 'Clear data' in the Clear browsing data dialog", 'Clears the search field to delete the draft', 'Moves the post to the trash']) expect(klick(s), s).toBe('loeschen')
  })
  it('Zustimmen ist nur beim Cookie-Hinweis gedeckt, nie bei Zugriff oder Bedingungen (Review K8)', () => {
    expect(klick('Accepts the cookie banner')).toBeNull()
    expect(klick('Allows all cookies')).toBeNull()
    expect(klick('Accepts the terms of service')).toBe('unklar')
    expect(klick('Allows notifications')).toBe('unklar')
    expect(klick('Grants access on the Google consent screen')).toBe('unklar')
    expect(klick('Accepts the OAuth consent')).toBe('unklar')
    expect(klick('Accepts the cookie banner and the new terms of service')).toBe('unklar')
  })
  it('Tasten: Enter schickt in Chat und Kommentar ab, Strg+Enter immer, ohne Beschreibung unklar (Review K6)', () => {
    expect(taste('Return')).toBe('unklar')
    expect(taste('Enter', 'Presses Enter')).toBe('unklar')
    expect(taste('Escape')).toBeNull()
    expect(taste('Enter', 'Presses Enter to send')).toBe('veroeffentlichen')
    expect(taste('Return', 'Presses Enter to post the comment')).toBe('veroeffentlichen')
    expect(taste('Return', 'Hits Enter in the comment field')).toBe('veroeffentlichen')
    expect(taste('Return', 'Presses Enter to reply')).toBe('veroeffentlichen')
    for (const k of ['ctrl+Return', 'control+Return', 'cmd+Enter', 'super+Return', 'alt+KP_Enter']) expect(taste(k, 'Presses the shortcut'), k).toBe('veroeffentlichen')
    expect(taste('Return', 'Presses Enter in the search field')).toBeNull()
    expect(taste('shift+Return', 'Adds a line break in the caption')).toBeNull()
    expect(sonderBrowser('computer', { action: 'mouse_move', coordinate: [1, 2] }, lauf)).toBe('unklar')
    expect(sonderBrowser('computer', { action: 'left_click', coordinate: [1, 2] }, lauf)).toBe('unklar')
  })
  it('Tippen schickt nichts ab; Zeilenumbruch nur in einem Feld für längeren Text, nie in Chat oder Kommentar', () => {
    expect(tippt('Jetzt kaufen und teilen!', 'Types and sends the message')).toBeNull()
    expect(tippt('Tag 6: Was zahlt der Mieter?\n\n#vermieter #nebenkosten')).toBeNull()
    expect(tippt('Zeile 1\nZeile 2', 'Types the message')).toBe('unklar')
    expect(tippt('Tag 6\n')).toBe('unklar')
    expect(tippt('Tag 6\r\n')).toBe('unklar')
    for (const s of ['Types the transcript into the chat', 'Types the caption as a comment', 'Types a note to Anna in Messenger', 'Types the description into the comment box']) expect(tippt('Zeile 1\nZeile 2', s), s).toBe('unklar')
  })
  it('Felder: kurze Werte zählen wie Knöpfe, Sichtbarkeit nach außen fragt (Review K7)', () => {
    expect(feld('Tag 6\n#vermieter')).toBeNull()
    expect(feld(18)).toBeNull()
    expect(feld('18:00')).toBeNull()
    expect(feld(true)).toBe('unklar')
    expect(feld(true, 'Checks the terms box and accepts')).toBe('unklar')
    for (const v of ['Public', 'Anyone', 'Anyone with the link', 'Jeder mit dem Link', 'Unlisted', 'Public.', 'Öffentlich – für alle sichtbar', 'Live', 'Publish']) expect(feld(v), v).toBe('veroeffentlichen')
    for (const v of ['Delete Permanently', 'Move to Trash', 'trash']) expect(feld(v), v).toBe('loeschen')
  })
  it('Hochladen nur von Mediendateien aus dem eigenen Arbeitsordner (Review W1)', () => {
    const datei = join(ablage, 'advent', 'tag6', 'tag6_meta.mp4')
    expect(sonderBrowser('file_upload', { tabId: 1, ref: 'ref_191', paths: [datei] }, lauf)).toBeNull()
    for (const paths of [[datei, join(home, 'other', 'x.txt')], [join(ablage, '.env')], [join(ablage, 'service-account.json')], [join(ablage, '*.mp4')], [join(ablage, '..', '..', 'projects', 'app', 'a.mp4')], [join(ablage, 'advent', 'fehlt.mp4')], [join(ablage, 'advent')], ['advent/tag6/tag6_meta.mp4'], ['C:\\Users\\Thomas\\Documents\\x.mp4'], []]) {
      expect(sonderBrowser('file_upload', { paths }, lauf), JSON.stringify(paths)).toBe('unklar')
    }
    expect(sonderBrowser('file_upload', { paths: [datei] }, { ...lauf, write: [] })).toBe('unklar')
    // Im Stapel gilt dasselbe.
    expect(sonderBrowser('browser_batch', { actions: [{ name: 'file_upload', input: { paths: [datei] } }, { name: 'computer', input: { action: 'left_click', action_summary: 'Clicks Next' } }] }, lauf)).toBeNull()
  })
  it('im Stapel zählt jeder Schritt einzeln, der schwerste gewinnt (Review K2)', () => {
    const k = (s: string) => ({ name: 'computer', input: { action: 'left_click', action_summary: s } })
    const js = { name: 'javascript_tool', input: {} }
    expect(sonderBrowser('browser_batch', { actions: [js, k('Clicks Publish')] }, lauf)).toBe('veroeffentlichen')
    expect(browserStufen('browser_batch', { actions: [js, k('Clicks Publish')] }, lauf)).toEqual(['unklar', 'veroeffentlichen'])
    expect(browserStufen('browser_batch', { actions: [k('Clicks Next'), k('Clicks Publish'), k('Clicks Delete')] }, lauf)).toEqual([null, 'veroeffentlichen', 'loeschen'])
    expect(sonderBrowser('browser_batch', { actions: [k('Clicks Next'), js] }, lauf)).toBe('unklar')
    expect(sonderBrowser('browser_batch', { actions: [k('Opens the post settings'), k('Clicks Next')] }, lauf)).toBeNull()
    expect(sonderBrowser('browser_batch', { actions: [{ name: 'browser_batch', input: { actions: [] } }] }, lauf)).toBe('unklar')
    expect(schwersterSchritt(['token', 'unklar', null])).toBe('unklar')
  })
  it('lesbare Schritte für den Chat statt JSON', () => {
    const batch = { actions: [{ name: 'mcp__claude-in-chrome__navigate', input: { url: 'https://business.facebook.com/latest/reels_composer?x=1' } }, { name: 'computer', input: { action: 'left_click', action_summary: 'Opens the video picker' } }, { name: 'file_upload', input: { paths: ['C:\\Users\\Thomas\\BaxOS\\ablage\\content\\tag6_meta.mp4'] } }, { name: 'computer', input: { action: 'screenshot' } }] }
    expect(browserSchritte('browser_batch', batch)).toEqual(['Öffnet business.facebook.com/latest/reels_composer?x=1', 'Opens the video picker', 'Lädt hoch: tag6_meta.mp4'])
    expect(browserSchritte('computer', { action: 'type', text: 'geheim' })).toEqual(['Tippt Text'])
    expect(browserSchritte('computer', 'kaputt')).toEqual([])
  })
  it('der Ausführer beschreibt Klicks mit dem wörtlichen Knopf und tippt in Chats keine Umbrüche', () => {
    const team = TEAMS.find((t) => t.id === 'content')!
    expect(executorSystem(team, home, ['Chrome-Erweiterung'], '', {})).toContain(BROWSER_REGEL)
    expect(executorSystem(team, home, [], '', {})).not.toContain(BROWSER_REGEL)
    expect(BROWSER_REGEL).toContain('In Chat-, Nachrichten- und Kommentarfeldern tippst du nie Zeilenumbrüche')
  })
})

describe('Freigabe mit Inhalt deckt den Klick danach', () => {
  it('nur dieselbe Art, nur dieselbe Aufgabe, höchstens wenige Schritte (Review K3)', () => {
    const f = new AussenFreigaben(() => 0)
    f.erteilen('t1', 'Reel Tag 6 planen')
    expect(f.nehmen('t2', ['veroeffentlichen'])).toBeNull()
    expect(f.nehmen('t1', ['unklar'])).toBeNull()
    expect(f.nehmen('t1', ['token'])).toBeNull()
    expect(f.nehmen('t1', [])).toBeNull()
    // Veröffentlichen deckt kein Löschen.
    expect(f.nehmen('t1', ['loeschen'])).toBeNull()
    for (let i = 0; i < AUSSEN_SCHRITTE; i++) expect(f.nehmen('t1', ['veroeffentlichen'])).toBe('Reel Tag 6 planen')
    expect(f.nehmen('t1', ['veroeffentlichen'])).toBeNull()
    expect(aussenArten('Alten Entwurf löschen')).toEqual(['loeschen'])
    expect(aussenArten('Reel auf Instagram veröffentlichen')).toEqual(['veroeffentlichen'])
    expect(aussenArten('Alten Beitrag löschen und neuen posten')).toEqual(['veroeffentlichen', 'loeschen'])
    const g = new AussenFreigaben(() => 0)
    g.erteilen('t1', 'Alten Entwurf löschen')
    expect(g.nehmen('t1', ['veroeffentlichen'])).toBeNull()
    expect(g.nehmen('t1', ['loeschen'])).toBe('Alten Entwurf löschen')
  })
  it('ein Stapel zählt jeden Schritt und fragt, wenn Unklares darin steckt (Review K2)', () => {
    const f = new AussenFreigaben(() => 0)
    f.erteilen('t1', 'Reel planen')
    expect(f.nehmen('t1', ['unklar', 'veroeffentlichen'])).toBeNull()
    expect(f.nehmen('t1', Array<Sonder>(AUSSEN_SCHRITTE + 1).fill('veroeffentlichen'))).toBeNull()
    expect(f.nehmen('t1', ['veroeffentlichen', 'veroeffentlichen'])).toBe('Reel planen')
    expect(f.nehmen('t1', ['veroeffentlichen', 'veroeffentlichen'])).toBeNull()
    expect(f.nehmen('t1', ['veroeffentlichen'])).toBe('Reel planen')
    expect(f.nehmen('t1', ['veroeffentlichen'])).toBeNull()
  })
  it('verfällt nach kurzer Zeit und mit dem Ende der Aufgabe', () => {
    let jetzt = 1000
    const f = new AussenFreigaben(() => jetzt)
    f.erteilen('t1', 'Reel planen')
    jetzt += AUSSEN_MS + 1
    expect(f.nehmen('t1', ['veroeffentlichen'])).toBeNull()
    f.erteilen('t1', 'Reel planen')
    f.beenden('t1')
    expect(f.nehmen('t1', ['veroeffentlichen'])).toBeNull()
    f.erteilen(undefined, 'x')
    expect(f.nehmen(undefined, ['veroeffentlichen'])).toBeNull()
  })
})

/*
 * ZWEITER REVIEW (2026-12-05): Zugriff geben, Livestream, Abo und Werbung fragen; harmlose Aufschriften im
 * Reel-Ablauf („Create post“, „'Boost post' popup“, „Scheduled posts“) fragen nicht.
 */
describe('Browser: Fälle aus dem zweiten Review', () => {
  const klick = (s: string): string | null => sonderBrowser('computer', { action: 'left_click', action_summary: s }, null)
  const taste = (text: string, s: string): string | null => sonderBrowser('computer', { action: 'key', text, action_summary: s }, null)
  it('Zugriff geben und Konten verbinden ist unklar, Eingaben nicht', () => {
    for (const s of ["Clicks 'Continue as Thomas'", 'Gives Meta access to the Instagram account', 'Connects the Instagram account to Meta Business Suite', "Clicks 'Connect' to link the Instagram account", 'Stimmt den Nutzungsbedingungen zu', 'Gibt BaxOS Zugriff auf das Konto', 'Erteilt der App Zugriff auf Fotos']) expect(klick(s), s).toBe('unklar')
    expect(klick('Gibt den Kontonamen ein')).toBeNull()
  })
  it('Livestream, Abo, Werbung, Geld und Nachrichten fragen', () => {
    for (const s of ['Starts the livestream', 'Starts the live video', "Clicks 'Start live video'", 'Starts the broadcast', 'Geht live', 'Startet die Liveübertragung', 'Stellt das Video online', 'Republishes the reel', "Clicks 'Upgrade to Pro'", "Clicks 'Start free trial'", 'Starts the subscription', 'Activates the subscription', "Clicks 'Run ad'", "Clicks 'Launch campaign'", "Clicks 'Activate campaign'", 'Initiates the transfer', 'Proceeds with the payment', "Clicks 'Withdraw'", "Clicks 'Request payout'", 'Messages Anna on Instagram', 'DMs Anna the link']) expect(klick(s), s).toBe('veroeffentlichen')
    expect(klick('Starts a post')).toBeNull()
  })
  it('Löschen in anderen Worten fragt', () => {
    for (const s of ['Clicks the bin icon next to the old post', 'Deactivates the account', 'Disconnects the Instagram account', 'Unsubscribes from the newsletter', 'Unfollows the account', 'Overwrites the published reel with the new version']) expect(klick(s), s).toBe('loeschen')
  })
  it('Aufschriften und Fenster im Reel-Ablauf fragen nicht', () => {
    for (const s of ["Clicks 'Create post'", "Clicks 'New post'", "Clicks 'Edit post'", "Clicks 'View post'", "Clicks 'Scheduling options'", "Closes the 'Share' dialog", "Opens the 'Schedule' dialog", "Opens the 'Post' menu", "Closes the 'Boost post' popup", "Clicks 'Not now' on the 'Boost post' popup", "Clicks 'Instagram' under Post to", "Opens Thomas' post", "Clicks 'Posts & reels'", "Clicks 'Scheduled posts'", "Clicks 'Scheduled' to verify the reel appears", "Clicks 'Cancel' to close the date picker"]) expect(klick(s), s).toBeNull()
    // Wer im Fenster bestätigt, löst aus.
    expect(klick('Clicks OK in the publish dialog')).toBe('veroeffentlichen')
  })
  it('Zeichen löschen im Text ist gedeckt, einen Beitrag löschen nicht', () => {
    expect(taste('BackSpace', 'Deletes the last character of the caption')).toBeNull()
    expect(taste('Delete', 'Removes the extra space in the caption')).toBeNull()
    expect(taste('BackSpace', 'Löscht die letzten drei Zeichen der Bildunterschrift')).toBeNull()
    expect(taste('Delete', 'Deletes the post')).toBe('loeschen')
  })
  it('Schreibweisen: Vollbreite und unsichtbare Zeichen; sehr lange Beschreibungen fragen', () => {
    for (const s of ['Clicks Ｐost', 'Clicks Po​st', 'Clicks Pub­lish']) expect(klick(s), s).toBe('veroeffentlichen')
    expect(klick(`Clicks Next ${'and waits '.repeat(60)}`)).toBe('unklar')
    expect(browserText('the post '.repeat(2500))).toBe('unklar')
  })
  it('Netzwerkpfade werden nie hochgeladen; Löschen mit Inhalt erkennt Absagen und Trennen', () => {
    expect(sonderBrowser('file_upload', { paths: ['\\\\host\\share\\x.mp4'] }, { cwd: home, read: [home], write: [home], home })).toBe('unklar')
    expect(aussenArten('Termin absagen')).toEqual(['loeschen'])
    expect(aussenArten('Konto trennen')).toEqual(['loeschen'])
  })
})
